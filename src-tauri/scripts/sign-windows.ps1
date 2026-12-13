<#
    Forwards Tauri Windows signCommand calls from src-tauri/ to the repository root script.
#>
[CmdletBinding()]
param(
    [Parameter(Mandatory = $true, Position = 0)]
    [string]$FilePath
)

$targetScript = Join-Path $PSScriptRoot '..\..\scripts\sign-windows.ps1'
& $targetScript -FilePath $FilePath
exit $LASTEXITCODE
