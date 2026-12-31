$ErrorActionPreference = 'Stop'
$serverRoot = Split-Path -Parent $PSScriptRoot
Set-Location $serverRoot

Write-Host '=== Earnify media upload -> Supabase Storage ===' -ForegroundColor Cyan
Write-Host 'Supabase dashboard -> Project Settings -> API -> Project URL (only https://xxxx.supabase.co, without /rest/v1).'
$supabaseUrl = Read-Host 'Paste Supabase project URL (or project ID)'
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
if ([string]::IsNullOrWhiteSpace($supabaseUrl)) { Write-Error 'Supabase URL is required.'; exit 1 }

try {
  $env:SUPABASE_URL = $supabaseUrl.Trim().TrimEnd('/')
  $env:SUPABASE_SERVICE_ROLE_KEY = $rawKey
  $env:SUPABASE_BUCKET = $bucket.Trim()
  $env:UPLOAD_DRIVER = 'supabase'
  node scripts/upload-media-to-supabase.mjs
  if ($LASTEXITCODE -ne 0) { throw 'Media upload failed.' }
  Write-Host ''
  Write-Host 'DONE. All media uploaded to Supabase Storage.' -ForegroundColor Green
} finally {
  Remove-Item Env:SUPABASE_URL, Env:SUPABASE_SERVICE_ROLE_KEY, Env:SUPABASE_BUCKET, Env:UPLOAD_DRIVER -ErrorAction SilentlyContinue
}
