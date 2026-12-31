# Optional: start Earnify online automatically when this Windows user logs in.
# Run once:  npm run autostart            (quick tunnel)
#            npm run autostart:domain     (your own domain via Cloudflare named tunnel)
# If PowerShell runs elevated it uses Task Scheduler; otherwise it drops a shortcut
# in the user Startup folder (no admin needed).
# Remove with:  npm run autostart:remove
param([switch]$Domain)

$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent $PSScriptRoot

if ($Domain) {
  $script = Join-Path $root 'scripts\start-custom-tunnel.ps1'
  $tokenFile = Join-Path $root '.tunnel-token.txt'
  $configFile = Join-Path $root 'bin\earnify-local.yml'
  $hasToken = $env:CLOUDFLARE_TUNNEL_TOKEN -or (Test-Path $tokenFile) -or (Test-Path $configFile)
  if (-not $hasToken) {
    Write-Error 'Domain tunnel not set up yet. Run "npm run domain:setup" once first.'
    exit 1
  }
} else {
  $script = Join-Path $root 'scripts\start-online.ps1'
}

$argsLine = "-NoProfile -WindowStyle Hidden -ExecutionPolicy Bypass -File `"$script`""

if (-not (Test-Path $script)) {
  Write-Error "$script not found. Make sure you run this from earnify\server (npm run autostart)."
  exit 1
}

$installed = $false
try {
  $action = New-ScheduledTaskAction -Execute 'powershell.exe' -Argument $argsLine
  $trigger = New-ScheduledTaskTrigger -AtLogOn
  $settings = New-ScheduledTaskSettingsSet -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries -RestartCount 3 -RestartInterval (New-TimeSpan -Minutes 1)
  Register-ScheduledTask -TaskName 'Earnify Online' -Action $action -Trigger $trigger -Settings $settings -Description 'Keeps the Earnify server + public tunnel running on this laptop.' -Force | Out-Null
  $installed = $true
  Write-Host 'Autostart task "Earnify Online" installed (Task Scheduler).'
} catch {
  try {
    $startup = [Environment]::GetFolderPath('Startup')
    $lnkPath = Join-Path $startup 'Earnify Online.lnk'
    $ws = New-Object -ComObject WScript.Shell
    $lnk = $ws.CreateShortcut($lnkPath)
    $lnk.TargetPath = 'powershell.exe'
    $lnk.Arguments = $argsLine
    $lnk.WorkingDirectory = $root
    $lnk.Save()
    $installed = $true
    Write-Host "Autostart startup shortcut installed: $lnkPath"
  } catch {
    Write-Error "Could not install autostart: $($_.Exception.Message)"
    exit 1
  }
}

if ($installed) {
  Write-Host 'The app + tunnel will start automatically the next time you log in.'
  if (-not $Domain) {
    Write-Host 'The public URL is saved to server\.public-url.txt each launch.'
  }
  Write-Host 'Remove it later with: npm run autostart:remove'
}
