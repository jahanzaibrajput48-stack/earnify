# Earnify - public online mode (Cloudflare Quick Tunnel, no account needed)
# Keeps this laptop as the server and prints a temporary https://<name>.trycloudflare.com URL.
# Usage: npm run online   (from the server folder)
$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent $PSScriptRoot
Set-Location $root

$binDir = Join-Path $root 'bin'
$bin = Join-Path $binDir 'cloudflared.exe'
$errLog = Join-Path $binDir 'tunnel.err.log'
$outLog = Join-Path $binDir 'tunnel.out.log'
$urlFile = Join-Path $root '.public-url.txt'

if (-not (Test-Path $bin)) {
  Write-Host 'Downloading cloudflared (first run only)...'
  New-Item -ItemType Directory -Force $binDir | Out-Null
  Invoke-WebRequest -UseBasicParsing -Uri 'https://github.com/cloudflare/cloudflared/releases/latest/download/cloudflared-windows-amd64.exe' -OutFile $bin
}

function Test-App {
  try {
    $res = Invoke-WebRequest -UseBasicParsing -Uri 'http://localhost:4000/api/health' -TimeoutSec 3
    return $res.StatusCode -eq 200
  } catch { return $false }
}

$pgDir = Join-Path (Split-Path -Parent $root) 'postgres'
$pgCtl = Join-Path $pgDir 'bin\pg_ctl.exe'
$pgData = Join-Path $pgDir 'data'
if ((Test-Path $pgCtl) -and (Test-Path $pgData)) {
  & $pgCtl -D $pgData status *> $null
  if ($LASTEXITCODE -ne 0) {
    Write-Host 'Starting Postgres...'
    & $pgCtl -D $pgData -l (Join-Path $pgDir 'pg.log') -w start | Out-Null
  }
}

if (-not (Test-App)) {
  Write-Host 'Starting Earnify server...'
  $env:TRUST_PROXY = '1'
  $env:NODE_ENV = 'production'
  Start-Process -FilePath 'node' -ArgumentList 'src/index.js' -WorkingDirectory $root -WindowStyle Hidden
  for ($i = 0; $i -lt 30; $i++) {
    Start-Sleep -Seconds 2
    if (Test-App) { break }
  }
}

if (-not (Test-App)) {
  Write-Error 'Earnify server did not start on http://localhost:4000. Run "npm start" once and check the error.'
  exit 1
}

Write-Host ''
Write-Host 'Starting public tunnel. Keep this window open while the app should stay online.'
Write-Host 'The public https URL appears below in a few seconds (also saved to .public-url.txt).'
Write-Host ''

while ($true) {
  Remove-Item $errLog, $outLog -Force -ErrorAction SilentlyContinue
  New-Item -ItemType Directory -Force $binDir | Out-Null
  $proc = Start-Process -FilePath $bin `
    -ArgumentList 'tunnel','--url','http://localhost:4000','--no-autoupdate' `
    -RedirectStandardError $errLog -RedirectStandardOutput $outLog `
    -PassThru -WindowStyle Hidden

  $found = $false
  for ($i = 0; $i -lt 60; $i++) {
    Start-Sleep -Seconds 2
    if (Test-Path $errLog) {
      $matches = Select-String -Path $errLog -Pattern 'https://[a-z0-9-]{8,}\.trycloudflare\.com' -AllMatches -ErrorAction SilentlyContinue
      foreach ($m in $matches) {
        foreach ($hit in $m.Matches) {
          $url = $hit.Value
          if ($url -notmatch 'api\.trycloudflare\.com') {
            Set-Content -Path $urlFile -Value $url
            Write-Host ''
            Write-Host "  PUBLIC URL: $url" -ForegroundColor Green
            Write-Host '  Open this link on any device with internet. Keep this window open.'
            Write-Host ''
            $found = $true
            break
          }
        }
        if ($found) { break }
      }
    }
    if ($found) { break }
    if ($proc.HasExited) { break }
  }

  if (-not $found -and $proc.HasExited) {
    Write-Host 'Tunnel could not start (network hiccup). Retrying in 5 seconds...'
    Start-Sleep -Seconds 5
    continue
  }

  Wait-Process -Id $proc.Id -ErrorAction SilentlyContinue
  Write-Host 'Tunnel dropped. Reconnecting in 5 seconds...'
  Start-Sleep -Seconds 5
}
