param(
  [ValidateSet('start', 'stop', 'restart', 'status', 'open')]
  [string]$Action = 'status'
)
$ErrorActionPreference = 'Continue'

$serverDir = Split-Path -Parent $PSScriptRoot
$appRoot = Split-Path -Parent $serverDir
$logs = Join-Path $appRoot 'logs'
New-Item -ItemType Directory -Force $logs | Out-Null

$pgDir = Join-Path $appRoot 'postgres'
$pgCtl = Join-Path $pgDir 'bin\pg_ctl.exe'
$pgData = Join-Path $pgDir 'data'
$pgLog = Join-Path $pgDir 'pg.log'

$nodeExe = 'C:\Program Files\nodejs\node.exe'
if (-not (Test-Path $nodeExe)) {
  $cmd = Get-Command node -ErrorAction SilentlyContinue
  if ($cmd) { $nodeExe = $cmd.Source }
}

$cfExe = Join-Path $serverDir 'bin\cloudflared.exe'
$cfConfig = Join-Path $serverDir 'bin\earnify-local.yml'
$siteUrl = 'https://earnify.dpdns.org'

function Test-App {
  try { return (Invoke-WebRequest -UseBasicParsing -Uri 'http://localhost:4000/api/health' -TimeoutSec 3).StatusCode -eq 200 } catch { return $false }
}

function Test-Pg {
  try {
    $c = New-Object System.Net.Sockets.TcpClient
    $c.Connect('127.0.0.1', 5432)
    $ok = $c.Connected
    $c.Close()
    return $ok
  } catch { return $false }
}

function Get-TunnelProc {
  Get-CimInstance Win32_Process -Filter "Name='cloudflared.exe'" -ErrorAction SilentlyContinue |
    Where-Object { $_.CommandLine -and $_.CommandLine -like '*earnify-local*' } |
    Select-Object -First 1
}

function Stop-Supervisor {
  Get-CimInstance Win32_Process -Filter "Name='powershell.exe'" -ErrorAction SilentlyContinue |
    Where-Object { $_.CommandLine -and $_.CommandLine -like '*start-custom-tunnel*' } |
    ForEach-Object {
      Write-Host ('  Auto-restart supervisor band (PID ' + $_.ProcessId + ')')
      try { Stop-Process -Id $_.ProcessId -Force -ErrorAction Stop } catch {}
    }
}

function Start-Pg {
  if (Test-Pg) { Write-Host '  Postgres : already chal raha hai'; return }
  if (-not (Test-Path $pgCtl)) { Write-Host '  Postgres : ERROR - pg_ctl.exe nahi mila'; return }
  $pidFile = Join-Path $pgData 'postmaster.pid'
  if (Test-Path $pidFile) {
    $oldPid = 0
    try { $oldPid = [int](Get-Content $pidFile -TotalCount 1) } catch {}
    $alive = $false
    if ($oldPid -gt 0) { $alive = [bool](Get-Process -Id $oldPid -ErrorAction SilentlyContinue) }
    if (-not $alive) {
      Remove-Item $pidFile -Force -ErrorAction SilentlyContinue
      Write-Host '  Postgres : stale lock file saaf kiya'
    }
  }
  Write-Host '  Postgres : start ho raha hai...'
  Start-Process -FilePath $pgCtl -ArgumentList @('-D', "`"$pgData`"", '-l', "`"$pgLog`"", '-w', 'start') `
    -WindowStyle Hidden -RedirectStandardOutput (Join-Path $logs 'pg-start-out.log') -RedirectStandardError (Join-Path $logs 'pg-start-err.log')
  for ($i = 0; $i -lt 20; $i++) {
    Start-Sleep -Seconds 2
    if (Test-Pg) { Write-Host '  Postgres : OK (port 5432)'; return }
  }
  Write-Host '  Postgres : 40s me up nahi hua - postgres\pg.log dekhein'
}

function Stop-Pg {
  if (-not (Test-Pg)) {
    Write-Host '  Postgres : pehle se band'
    Remove-Item (Join-Path $pgData 'postmaster.pid') -Force -ErrorAction SilentlyContinue
    return
  }
  Write-Host '  Postgres : band ho raha hai...'
  Start-Process -FilePath $pgCtl -ArgumentList @('-D', "`"$pgData`"", '-m', 'fast', 'stop') `
    -WindowStyle Hidden -RedirectStandardOutput (Join-Path $logs 'pg-stop-out.log') -RedirectStandardError (Join-Path $logs 'pg-stop-err.log')
  for ($i = 0; $i -lt 12; $i++) {
    Start-Sleep -Seconds 2
    if (-not (Test-Pg)) { Write-Host '  Postgres : band'; return }
  }
  Write-Host '  Postgres : graceful nahi hua - force kill'
  Get-CimInstance Win32_Process -Filter "Name='postgres.exe'" -ErrorAction SilentlyContinue |
    Where-Object { $_.ExecutablePath -and $_.ExecutablePath -like "*$pgDir*" } |
    ForEach-Object { try { Stop-Process -Id $_.ProcessId -Force -ErrorAction Stop } catch {} }
  Remove-Item (Join-Path $pgData 'postmaster.pid') -Force -ErrorAction SilentlyContinue
  Write-Host '  Postgres : band (force)'
}

function Start-App {
  if (Test-App) { Write-Host '  Server   : already chal raha hai'; return }
  Get-CimInstance Win32_Process -Filter "Name='node.exe'" -ErrorAction SilentlyContinue |
    Where-Object { $_.CommandLine -and $_.CommandLine -like '*src/index.js*' } |
    ForEach-Object { try { Stop-Process -Id $_.ProcessId -Force -ErrorAction Stop } catch {} }
  if (-not (Test-Path $nodeExe)) { Write-Host '  Server   : ERROR - node.exe nahi mila'; return }
  Write-Host '  Server   : start ho raha hai...'
  $env:TRUST_PROXY = '1'
  $env:NODE_ENV = 'production'
  Start-Process -FilePath $nodeExe -ArgumentList 'src/index.js' -WorkingDirectory $serverDir -WindowStyle Hidden `
    -RedirectStandardOutput (Join-Path $logs 'prod-out.log') -RedirectStandardError (Join-Path $logs 'prod-err.log')
  for ($i = 0; $i -lt 30; $i++) {
    Start-Sleep -Seconds 2
    if (Test-App) { Write-Host '  Server   : OK (http://localhost:4000)'; return }
  }
  Write-Host '  Server   : 60s me up nahi hua - logs\prod-err.log dekhein'
}

function Stop-App {
  if (-not (Test-App)) { Write-Host '  Server   : pehle se band'; return }
  Write-Host '  Server   : graceful band ho raha hai...'
  & curl.exe -s -m 5 -X POST -H 'Host: localhost:4000' 'http://127.0.0.1:4000/api/system/shutdown' *> $null
  for ($i = 0; $i -lt 20; $i++) {
    Start-Sleep -Milliseconds 700
    if (-not (Test-App)) { Write-Host '  Server   : band (database safely closed)'; return }
  }
  Write-Host '  Server   : graceful reply nahi mila - force kill'
  Get-CimInstance Win32_Process -Filter "Name='node.exe'" -ErrorAction SilentlyContinue |
    Where-Object { $_.CommandLine -and $_.CommandLine -like '*src/index.js*' } |
    ForEach-Object { try { Stop-Process -Id $_.ProcessId -Force -ErrorAction Stop } catch {} }
}

function Start-Tunnel {
  if (Get-TunnelProc) { Write-Host '  Tunnel   : already chal raha hai'; return }
  if (-not (Test-Path $cfExe)) { Write-Host '  Tunnel   : ERROR - cloudflared.exe nahi mila'; return }
  if (-not (Test-Path $cfConfig)) { Write-Host '  Tunnel   : ERROR - earnify-local.yml nahi mila'; return }
  Write-Host '  Tunnel   : start ho raha hai...'
  Start-Process -FilePath $cfExe -ArgumentList @('tunnel', '--config', "`"$cfConfig`"", '--no-autoupdate', '--protocol', 'http2', 'run', 'earnify-local') `
    -WorkingDirectory $serverDir -WindowStyle Hidden -RedirectStandardOutput (Join-Path $logs 'tunnel-out.log') -RedirectStandardError (Join-Path $logs 'tunnel-err.log')
  Start-Sleep -Seconds 6
  if (Get-TunnelProc) { Write-Host '  Tunnel   : OK (http2)' } else { Write-Host '  Tunnel   : start nahi hua (logs\tunnel-err.log)' }
}

function Stop-Tunnel {
  $procs = @(Get-CimInstance Win32_Process -Filter "Name='cloudflared.exe'" -ErrorAction SilentlyContinue |
    Where-Object { $_.CommandLine -and $_.CommandLine -like '*earnify-local*' })
  if ($procs.Count -eq 0) { Write-Host '  Tunnel   : pehle se band'; return }
  foreach ($p in $procs) { try { Stop-Process -Id $p.ProcessId -Force -ErrorAction Stop } catch {} }
  Write-Host '  Tunnel   : band'
}

function Show-Status {
  $app = Test-App
  $pg = Test-Pg
  $tn = Get-TunnelProc
  $appText = 'BAND'
  if ($app) { $appText = 'CHAL RAHA HAI' }
  $pgText = 'BAND'
  if ($pg) { $pgText = 'CHAL RAHA HAI' }
  $tnText = 'BAND'
  if ($tn) { $tnText = 'CHAL RAHA HAI (PID ' + $tn.ProcessId + ', http2)' }
  Write-Host ''
  Write-Host '  ===== EARNIFY STATUS ====='
  Write-Host ('  Server  : ' + $appText)
  Write-Host ('  Postgres: ' + $pgText)
  Write-Host ('  Tunnel  : ' + $tnText)
  Write-Host ('  Website : ' + $siteUrl)
  Write-Host '  =========================='
}

switch ($Action) {
  'start' {
    Write-Host 'Earnify START...'
    Start-Pg
    Start-App
    Start-Tunnel
    Show-Status
  }
  'stop' {
    Write-Host 'Earnify STOP...'
    Stop-Supervisor
    Stop-Tunnel
    Stop-App
    Stop-Pg
    Show-Status
  }
  'restart' {
    Write-Host 'Earnify RESTART...'
    Stop-Supervisor
    Stop-Tunnel
    Stop-App
    Start-Pg
    Start-App
    Start-Tunnel
    Show-Status
  }
  'status' { Show-Status }
  'open' { Start-Process $siteUrl }
}
