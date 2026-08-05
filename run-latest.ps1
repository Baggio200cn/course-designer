# Yuke Agent - run latest code directly (no install, no packaging wait)
#
# NOTE: This file is intentionally ASCII-only.
#   Windows PowerShell 5.1 and cmd.exe both read script files as GBK on zh-CN systems,
#   so any UTF-8 Chinese text inside becomes mojibake and breaks parsing.
#   (Same class of bug recorded 2026-07-14: cmd .bat + UTF-8 Chinese = guaranteed failure.)
#
# Usage:  powershell -ExecutionPolicy Bypass -File run-latest.ps1

$ErrorActionPreference = 'Stop'
Set-Location -LiteralPath $PSScriptRoot
[Console]::OutputEncoding = [System.Text.Encoding]::UTF8

Write-Host '========================================' -ForegroundColor Cyan
Write-Host '  Yuke Agent - running LATEST code' -ForegroundColor Cyan
Write-Host '  Re-run this script after any code change.' -ForegroundColor Cyan
Write-Host '========================================' -ForegroundColor Cyan
Write-Host ''

$running = Get-Process electron -ErrorAction SilentlyContinue
if ($running) {
    Write-Host 'Closing running instance first (single-instance lock)...' -ForegroundColor Yellow
    $running | Stop-Process -Force
    Start-Sleep -Seconds 2
}

Write-Host '[1/2] Building renderer...' -ForegroundColor Green
& npx vite build --config vite.config.cjs
if ($LASTEXITCODE -ne 0) {
    Write-Host ''
    Write-Host 'BUILD FAILED - please send the error above to Claude.' -ForegroundColor Red
    Read-Host 'Press Enter to exit'
    exit 1
}

Write-Host ''
Write-Host '[2/2] Launching app (close the app window to exit)...' -ForegroundColor Green
Write-Host ''
& npx electron .
