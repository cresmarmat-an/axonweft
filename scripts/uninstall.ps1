<#
    Axonweft Windows CLI uninstaller.
    Locates the registered per-user NSIS uninstaller and removes the application cleanly.
#>
[CmdletBinding()]
param(
    [switch]$Interactive
)

$ErrorActionPreference = 'Stop'

$uninstallKeys = @(
    'HKCU:\Software\Microsoft\Windows\CurrentVersion\Uninstall\*',
    'HKLM:\Software\Microsoft\Windows\CurrentVersion\Uninstall\*',
    'HKLM:\Software\WOW6432Node\Microsoft\Windows\CurrentVersion\Uninstall\*'
)

$entry = Get-ItemProperty -Path $uninstallKeys -ErrorAction SilentlyContinue |
    Where-Object { $_.DisplayName -eq 'Axonweft' } |
    Select-Object -First 1

$uninstaller = $null
if ($entry -and $entry.UninstallString) {
    $raw = $entry.UninstallString.Trim()
    if ($raw.StartsWith('"')) {
        $uninstaller = $raw.Split('"')[1]
    } else {
        $uninstaller = ($raw -split '\s+')[0]
    }
}

if (-not $uninstaller -or -not (Test-Path $uninstaller)) {
    $fallback = Join-Path $env:LOCALAPPDATA 'Axonweft\uninstall.exe'
    if (Test-Path $fallback) {
        $uninstaller = $fallback
    }
}

if (-not $uninstaller -or -not (Test-Path $uninstaller)) {
    throw 'Axonweft installation was not found on this system.'
}

Write-Host "Running Axonweft uninstaller ($uninstaller)..."
$proc = if ($Interactive) {
    Start-Process -FilePath $uninstaller -Wait -PassThru
} else {
    Start-Process -FilePath $uninstaller -ArgumentList '/S' -Wait -PassThru
}

if ($proc.ExitCode -ne 0) {
    throw "Uninstaller exited with code $($proc.ExitCode)."
}

Write-Host 'Axonweft uninstalled successfully.'
