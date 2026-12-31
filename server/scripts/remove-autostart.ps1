# Removes the Earnify autostart entry (Task Scheduler task and/or Startup shortcut).
$ErrorActionPreference = 'Continue'

$removed = $false
try {
  Unregister-ScheduledTask -TaskName 'Earnify Online' -Confirm:$false -ErrorAction Stop
  Write-Host 'Scheduled task "Earnify Online" removed.'
  $removed = $true
} catch {
  Write-Host 'No scheduled task found.'
}

$lnkPath = Join-Path ([Environment]::GetFolderPath('Startup')) 'Earnify Online.lnk'
if (Test-Path $lnkPath) {
  Remove-Item $lnkPath -Force
  Write-Host "Startup shortcut removed: $lnkPath"
  $removed = $true
} else {
  Write-Host 'No startup shortcut found.'
}

if (-not $removed) {
  Write-Host 'Nothing to remove. Autostart was not installed.'
}
