#Requires -RunAsAdministrator
# Add MSYS2 and Mirra binaries to Windows Defender exclusions
# Run this script as Administrator (right-click > Run with PowerShell)

$ErrorActionPreference = 'Stop'

$exclusions = @(
    'C:\Users\Qualitrix\msys64'
    'D:\AndroMirror\mirrordesk\resources\ios\uxplay.exe'
    'D:\AndroMirror\mirrordesk\resources\ios\uxplay.exe.msvcrt.bak'
    'D:\AndroMirror\mirrordesk\resources\ios\uxplay.exe.official-ucrt.bak'
    'D:\AndroMirror\mirrordesk\resources\ios\pymobiledevice3.exe'
    'C:\Users\Qualitrix\AppData\Local\Temp\uxplay-nobonjour'
)

Write-Host "Adding Windows Defender exclusions..." -ForegroundColor Cyan

foreach ($path in $exclusions) {
    try {
        Add-MpPreference -ExclusionPath $path -ErrorAction Stop
        Write-Host "  [OK] $path" -ForegroundColor Green
    } catch {
        Write-Host "  [SKIP] $path - $($_.Exception.Message)" -ForegroundColor Yellow
    }
}

Write-Host ""
Write-Host "Current exclusions:" -ForegroundColor Cyan
Get-MpPreference | Select-Object -ExpandProperty ExclusionPath
