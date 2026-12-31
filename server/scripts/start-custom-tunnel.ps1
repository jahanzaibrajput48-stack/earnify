# Earnify - online mode with your own domain (Cloudflare named tunnel).
# Starts Postgres, the Node server and the tunnel, then supervises them.
# Invoked at login by the "Earnify Online" Startup shortcut (hidden window).
$ErrorActionPreference = 'Continue'

$root = Split-Path -Parent $PSScriptRoot
$appRoot = Split-Path -Parent $root
$logs = Join-Path $appRoot 'logs'
New-Item -ItemType Directory -Force $logs | Out-Null
$logFile = Join-Path $logs 'autostart.log'

function Log($msg) {
  $line = "$(Get-Date -Format 'yyyy-MM-dd HH:mm:ss') $msg"
  try { Add-Content -Path $logFile -Value $line -Encoding UTF8 } catch {}
}

Set-Location $root
Log '--- autostart run ---'

$bin = Join-Path $root 'bin\cloudflared.exe'
$configPath = Join-Path $root 'bin\earnify-local.yml'
$tokenFile = Join-Path $root '.tunnel-token.txt'

$nodeExe = 'C:\Program Files\nodejs\node.exe'
if (-not (Test-Path $nodeExe)) {
  $cmd = Get-Command node -ErrorAction SilentlyContinue
  if ($cmd) { $nodeExe = $cmd.Source }
}

function Test-App {
  try {
    $res = Invoke-WebRequest -UseBasicParsing -Uri 'http://localhost:4000/api/health' -TimeoutSec 3
    return $res.StatusCode -eq 200
  } catch { return $false }
}

function Start-Postgres {
  $pgDir = Join-Path $appRoot 'postgres'
  $pgCtl = Join-Path $pgDir 'bin\pg_ctl.exe'
  $pgData = Join-Path $pgDir 'data'
  if (-not ((Test-Path $pgCtl) -and (Test-Path $pgData))) { return }
  & $pgCtl -D $pgData status *> $null
  if ($LASTEXITCODE -ne 0) {
    Log 'starting postgres'
    # Never pipe pg_ctl output: the postgres server inherits the pipe handle and PowerShell waits forever.
    $proc = Start-Process -FilePath $pgCtl -ArgumentList @('-D', "`"$pgData`"", '-l', "`"$(Join-Path $pgDir 'pg.log')`"", '-w', 'start') `
      -WindowStyle Hidden -RedirectStandardOutput (Join-Path $logs 'pg-start-out.log') -RedirectStandardError (Join-Path $logs 'pg-start-err.log') -PassThru
    if ($proc.WaitForExit(30000)) { Log 'postgres start finished' }
    else { Log 'pg_ctl start still running after 30s' }
  }
}

function Stop-StaleNode {
  Get-CimInstance Win32_Process -Filter "Name='node.exe'" -ErrorAction SilentlyContinue |
    Where-Object { $_.CommandLine -and $_.CommandLine -like '*src/index.js*' } |
    ForEach-Object {
      Log "stopping unresponsive node PID=$($_.ProcessId)"
      try { Stop-Process -Id $_.ProcessId -Force -ErrorAction SilentlyContinue } catch {}
    }
}

function Start-NodeServer {
  if (-not (Test-Path $nodeExe)) { Log "node.exe not found ($nodeExe)"; return }
  # A hung node (e.g. frozen console) still holds port 4000, so clear it before starting a fresh one.
  Stop-StaleNode
  Log "starting node server ($nodeExe)"
  $env:TRUST_PROXY = '1'
  $env:NODE_ENV = 'production'
  Start-Process -FilePath $nodeExe -ArgumentList 'src/index.js' -WorkingDirectory $root -WindowStyle Hidden `
    -RedirectStandardOutput (Join-Path $logs 'prod-out.log') -RedirectStandardError (Join-Path $logs 'prod-err.log')
  for ($i = 0; $i -lt 30; $i++) {
    Start-Sleep -Seconds 2
    if (Test-App) { Log 'server is up'; return }
  }
  Log 'server did not respond within 60s'
}

function Get-TunnelProcess {
  Get-CimInstance Win32_Process -Filter "Name='cloudflared.exe'" -ErrorAction SilentlyContinue |
    Where-Object { $_.CommandLine -and $_.CommandLine -like "*earnify-local*" } |
    Select-Object -First 1
}

function Start-Tunnel {
  if ($null -eq $modeArgs) { return $null }
  $proc = Start-Process -FilePath $bin -ArgumentList $modeArgs -PassThru -WindowStyle Hidden `
    -RedirectStandardOutput (Join-Path $logs 'tunnel-out.log') -RedirectStandardError (Join-Path $logs 'tunnel-err.log')
  Log "tunnel process started PID=$($proc.Id)"
  return $proc
}

Start-Postgres
if (-not (Test-App)) { Start-NodeServer }
if (-not (Test-App)) { Log 'server not running yet; supervisor will keep retrying' }

$modeArgs = $null
if (Test-Path $configPath) {
  $modeArgs = "tunnel --config `"$configPath`" --no-autoupdate --protocol http2 run earnify-local"
} else {
  $token = $env:CLOUDFLARE_TUNNEL_TOKEN
  if (-not $token -and (Test-Path $tokenFile)) {
    $token = (Get-Content $tokenFile -TotalCount 1).Trim()
  }
  if ($token) { $modeArgs = "tunnel --no-autoupdate run --token `"$token`"" }
}

if (-not $modeArgs) {
  Log 'no tunnel credentials found'
  exit 1
}
if (-not (Test-Path $bin)) {
  Log "cloudflared missing at $bin"
  exit 1
}

$tunnel = Get-TunnelProcess
if ($tunnel) {
  Log "tunnel already running PID=$($tunnel.ProcessId)"
} else {
  $tunnelProc = Start-Tunnel
}

# Supervisor: keep server and tunnel alive for this login session.
$failCount = 0
while ($true) {
  Start-Sleep -Seconds 15
  try {
    if (Test-App) {
      $failCount = 0
    } else {
      $failCount++
      if ($failCount -ge 2) {
        Log 'health check failed twice, restarting server'
        Start-Postgres
        Start-NodeServer
        $failCount = 0
      }
    }
  } catch {}

  $proc = Get-TunnelProcess
  if (-not $proc) {
    Log 'tunnel process not running, restarting in 5s'
    Start-Sleep -Seconds 5
    $tunnelProc = Start-Tunnel
  }
}
