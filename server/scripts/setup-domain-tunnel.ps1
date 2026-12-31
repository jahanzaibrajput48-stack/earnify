# Earnify - one-time setup for your own domain (no token copying needed).
# Run once:  npm run domain:setup
# A browser tab opens on Cloudflare: log in, pick the earnify.dpdns.org zone, click Authorize.
# This script then creates a local tunnel, routes earnify.dpdns.org to it and keeps it running.
$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent $PSScriptRoot
Set-Location $root

$binDir = Join-Path $root 'bin'
$bin = Join-Path $binDir 'cloudflared.exe'
$cfDir = Join-Path $env:USERPROFILE '.cloudflared'
$cert = Join-Path $cfDir 'cert.pem'
$tunnelName = 'earnify-local'
$hostname = 'earnify.dpdns.org'
$configPath = Join-Path $binDir "$tunnelName.yml"
$errLog = Join-Path $binDir 'tunnel-domain.err.log'
$outLog = Join-Path $binDir 'tunnel-domain.out.log'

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

if (-not (Test-App)) {
  Write-Host 'Starting Earnify server...'
  $env:TRUST_PROXY = '1'
  Start-Process -FilePath 'node' -ArgumentList 'src/index.js' -WorkingDirectory $root -WindowStyle Hidden
  for ($i = 0; $i -lt 30; $i++) {
    Start-Sleep -Seconds 2
    if (Test-App) { break }
  }
}
if (-not (Test-App)) {
  Write-Error 'Earnify server did not start on http://localhost:4000.'
  exit 1
}

if (-not (Test-Path $cert)) {
  Write-Host ''
  Write-Host 'A browser tab will open. Log in to Cloudflare, select the zone' -ForegroundColor Yellow
  Write-Host "  $hostname" -ForegroundColor Yellow
  Write-Host 'and click "Authorize". Then come back to this window.' -ForegroundColor Yellow
  Write-Host ''
  & $bin tunnel login
  if (-not (Test-Path $cert)) {
    Write-Error 'Cloudflare login was not completed, so no certificate was saved. Run npm run domain:setup again.'
    exit 1
  }
}

$id = $null
try {
  $createOut = (& $bin tunnel create $tunnelName 2>&1 | Out-String)
  if ($createOut -match 'with id ([0-9a-fA-F-]{36})') { $id = $Matches[1] }
} catch { }

if (-not $id) {
  try {
    $listJson = (& $bin tunnel list --output json 2>$null | Out-String)
    $tunnels = $listJson | ConvertFrom-Json
    $match = $tunnels | Where-Object { $_.name -eq $tunnelName } | Select-Object -First 1
    if ($match) { $id = $match.id }
  } catch { }
}

if (-not $id) {
  Write-Error 'Could not create or find the tunnel. Check the Cloudflare login certificate and try again.'
  exit 1
}

$credFile = Join-Path $cfDir "$id.json"
if (-not (Test-Path $credFile)) {
  Write-Error "Tunnel credentials missing: $credFile"
  exit 1
}

$yaml = @"
tunnel: $id
credentials-file: $credFile
ingress:
  - hostname: $hostname
    service: http://localhost:4000
  - service: http_status:404
"@
Set-Content -Path $configPath -Value $yaml -Encoding Ascii

Write-Host "Routing $hostname to the tunnel..."
& $bin tunnel route dns $tunnelName $hostname 2>&1 | ForEach-Object { Write-Host "  $_" }

Write-Host ''
Write-Host "  YOUR DOMAIN: https://$hostname" -ForegroundColor Green
Write-Host '  Keep this window open. The tunnel reconnects automatically if it drops.'
Write-Host ''

while ($true) {
  Remove-Item $errLog, $outLog -Force -ErrorAction SilentlyContinue
  $argLine = "tunnel --config `"$configPath`" run $tunnelName"
  $proc = Start-Process -FilePath $bin -ArgumentList $argLine -RedirectStandardError $errLog -RedirectStandardOutput $outLog -PassThru -WindowStyle Hidden
  Start-Sleep -Seconds 4
  if ($proc.HasExited) {
    Write-Host 'Tunnel failed to start. Retrying in 5 seconds...'
    Start-Sleep -Seconds 5
    continue
  }
  Wait-Process -Id $proc.Id -ErrorAction SilentlyContinue
  Write-Host 'Tunnel dropped. Reconnecting in 5 seconds...'
  Start-Sleep -Seconds 5
}
