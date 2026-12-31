$ErrorActionPreference = 'Stop'
$serverRoot = Split-Path -Parent $PSScriptRoot
Set-Location $serverRoot

$backupDir = Join-Path $serverRoot 'backups'
$backup = Get-ChildItem -Path $backupDir -Filter 'postgres-*.json.gz' -File |
  Sort-Object LastWriteTime -Descending |
  Select-Object -First 1
if (-not $backup) {
  Write-Error "No database backup found in $backupDir. Start the server once so it creates a backup, then retry."
  exit 1
}

Write-Host '=== Earnify cloud migration (Neon + Supabase) ===' -ForegroundColor Cyan
Write-Host "Database backup: $($backup.Name)"
Write-Host ''
Write-Host 'Neon dashboard -> project neon-blue-umbrella -> Connect -> copy the full PostgreSQL connection string (postgresql://...).'
Write-Host 'Copy the Neon DATABASE_URL now (including password), then return here.'
Read-Host 'Press Enter to read Neon DATABASE_URL from clipboard' | Out-Null
$dbUrl = ([string](Get-Clipboard -Raw)).Trim()
if ($dbUrl -notmatch '^postgres(ql)?://') { Write-Error 'Clipboard does not contain a postgresql:// connection string. Copy Neon DATABASE_URL and retry.'; exit 1 }
Write-Host 'Neon URL read from clipboard (hidden).'
Write-Host ''
Write-Host 'Supabase dashboard -> Project Settings -> API -> Project URL (only https://xxxx.supabase.co, without /rest/v1).'
$supabaseUrl = Read-Host 'Paste Supabase project URL (or project ID)'
Write-Host 'Upload media again? Enter = skip (already uploaded), type u = upload again'
$mediaChoice = Read-Host 'Media'
$doMedia = $mediaChoice -match '^[uU]'
Write-Host 'Supabase dashboard -> Project Settings -> API Keys -> Legacy anon, service_role API keys -> copy service_role (eyJ... JWT).'
Write-Host 'New sb_secret_ keys are not accepted by Storage API on all projects; legacy service_role JWT works.'
Write-Host 'Copy the service_role key now (Ctrl+C in dashboard), then return here.'
Read-Host 'Press Enter to read the key from clipboard' | Out-Null
$rawKey = [string](Get-Clipboard -Raw)
$rawKey = $rawKey.Trim()
if ([string]::IsNullOrWhiteSpace($rawKey)) { Write-Error 'Clipboard is empty. Copy the service_role key first, then run again.'; exit 1 }
if ($rawKey -notmatch '^(eyJ|sb_secret_)') { Write-Error 'Clipboard does not contain a Supabase key. Copy service_role key (eyJ...) and retry.'; exit 1 }
$bucket = Read-Host 'Storage bucket name (Enter for earnify-uploads)'
if ([string]::IsNullOrWhiteSpace($bucket)) { $bucket = 'earnify-uploads' }

if ([string]::IsNullOrWhiteSpace($dbUrl) -or [string]::IsNullOrWhiteSpace($supabaseUrl)) {
  Write-Error 'DATABASE_URL and Supabase URL are required.'
  exit 1
}

try {
  $env:DATABASE_URL = $dbUrl.Trim()
  $env:SUPABASE_URL = $supabaseUrl.Trim().TrimEnd('/')
  $env:SUPABASE_SERVICE_ROLE_KEY = $rawKey
  $env:SUPABASE_BUCKET = $bucket.Trim()

  Write-Host ''
  Write-Host 'Step 1: restoring database to Neon...' -ForegroundColor Yellow
  node scripts/restore-postgres.mjs $backup.FullName
  if ($LASTEXITCODE -ne 0) { throw 'Database restore failed.' }

  if ($doMedia) {
    Write-Host ''
    Write-Host 'Step 2: uploading media to Supabase Storage...' -ForegroundColor Yellow
    node scripts/upload-media-to-supabase.mjs
    if ($LASTEXITCODE -ne 0) { throw 'Media upload failed.' }
  } else {
    Write-Host 'Media upload skipped (already uploaded).'
  }

  Write-Host ''
  Write-Host 'DONE. Database is in Neon and media is in Supabase Storage.' -ForegroundColor Green
  Write-Host 'Next: set these Environment Variables in Koyeb (never share them in chat):'
  Write-Host '  DATABASE_URL, SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY, SUPABASE_BUCKET'
  Write-Host '  UPLOAD_DRIVER=supabase, NODE_ENV=production, TRUST_PROXY=1, PORT=4000'
  Write-Host '  PUBLIC_SITE_URL, JWT_SECRET, ADMIN_PANEL_PASSWORD, SMTP_* (copy from server/.env)'
} finally {
  Remove-Item Env:DATABASE_URL, Env:SUPABASE_URL, Env:SUPABASE_SERVICE_ROLE_KEY, Env:SUPABASE_BUCKET -ErrorAction SilentlyContinue
}
