# Registers the DLoader native messaging host with Chrome/Edge on Windows.
#
#   powershell -ExecutionPolicy Bypass -File install.ps1 [-ExtensionId <ID>] [-Browser chrome|edge|all]
#
# -ExtensionId is optional; it defaults to the ID pinned by the manifest "key"
# (see scripts/make-key.mjs). Pass one only if you changed the key.

param(
  [string]$ExtensionId = 'hhhjnpkljgcceidnhcoedhjmopocbhcf',  # keep in sync with extension/manifest.json "key"
  [ValidateSet('chrome', 'edge', 'all')][string]$Browser = 'chrome'
)

$ErrorActionPreference = 'Stop'
$RepoRoot    = Split-Path -Parent $PSScriptRoot
$HelperEntry = Join-Path $RepoRoot 'helper\src\index.js'
$Wrapper     = Join-Path $RepoRoot 'helper\dloader-helper.cmd'
$HostName    = 'com.dloader.helper'
$Template    = Join-Path $PSScriptRoot 'com.dloader.helper.template.json'

$node = (Get-Command node -ErrorAction SilentlyContinue).Source
if (-not $node) { throw 'node not found on PATH - install Node.js 18+ from https://nodejs.org' }
if (-not (Test-Path $HelperEntry)) { throw "helper not found at $HelperEntry" }

$missing = @()
if (-not (Get-Command yt-dlp -ErrorAction SilentlyContinue)) { $missing += 'yt-dlp' }
if (-not (Get-Command ffmpeg -ErrorAction SilentlyContinue)) { $missing += 'ffmpeg' }
if (-not (Get-Command deno -ErrorAction SilentlyContinue)) { $missing += 'deno' }
if ($missing.Count -gt 0) {
  Write-Warning "$($missing -join ', ') not found on PATH - some or all downloads will fail until installed."
  Write-Host "  winget install yt-dlp Gyan.FFmpeg DenoLand.Deno" -ForegroundColor Yellow
  Write-Host "  yt-dlp: https://github.com/yt-dlp/yt-dlp#installation" -ForegroundColor Yellow
}

Write-Host "Using extension ID: $ExtensionId"

# 1. wrapper batch file Chrome will spawn
"@echo off`r`n`"$node`" `"$HelperEntry`" %*" | Set-Content -Encoding ASCII $Wrapper
Write-Host "wrote wrapper: $Wrapper"

# 2. manifest file (written next to the wrapper) + registry pointer
$manifestPath = Join-Path $RepoRoot 'helper\com.dloader.helper.json'
(Get-Content $Template -Raw).
  Replace('__HELPER_PATH__', $Wrapper.Replace('\', '\\')).
  Replace('__EXTENSION_ID__', $ExtensionId) |
  Set-Content -Encoding UTF8 $manifestPath
Write-Host "wrote manifest: $manifestPath"

$targets = @()
if ($Browser -eq 'all') { $targets = @('chrome', 'edge') } else { $targets = @($Browser) }

foreach ($b in $targets) {
  $key = if ($b -eq 'edge') {
    "HKCU:\Software\Microsoft\Edge\NativeMessagingHosts\$HostName"
  } else {
    "HKCU:\Software\Google\Chrome\NativeMessagingHosts\$HostName"
  }
  New-Item -Path $key -Force | Out-Null
  Set-ItemProperty -Path $key -Name '(Default)' -Value $manifestPath
  Write-Host "registered: $key -> $manifestPath"
}

Write-Host ''
Write-Host 'Done. Fully quit and reopen the browser, then click the DLoader icon.'
