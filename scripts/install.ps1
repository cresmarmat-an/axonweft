<#
    Axonweft Windows CLI installer.
    Downloads the official NSIS setup executable from GitHub Releases,
    verifies its SHA-256 digest against SHA256SUMS.txt, and installs silently
    into the current user profile without requiring administrator privileges.
#>
[CmdletBinding()]
param(
    [string]$Version = 'latest',
    [switch]$Interactive
)

$ErrorActionPreference = 'Stop'
[Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12

$repo = 'cresmarmat-an/axonweft'
$apiUrl = if ($Version -eq 'latest') {
    "https://api.github.com/repos/$repo/releases/latest"
} else {
    $tag = if ($Version.StartsWith('v')) { $Version } else { "v$Version" }
    "https://api.github.com/repos/$repo/releases/tags/$tag"
}

$headers = @{
    'User-Agent' = 'Axonweft-Installer/0.1.2'
    'Accept'     = 'application/vnd.github+json'
}

Write-Host "Fetching release metadata from $repo ($Version)..."
try {
    $release = Invoke-RestMethod -Uri $apiUrl -Headers $headers -Method Get
} catch {
    throw "Failed to fetch release '$Version' from https://github.com/$repo/releases. Ensure a release has been published. Details: $($_.Exception.Message)"
}

$setupAsset = $release.assets | Where-Object { $_.name -like '*_x64-setup.exe' } | Select-Object -First 1
if (-not $setupAsset) {
    throw "Release $($release.tag_name) does not contain an x64 NSIS setup executable (*_x64-setup.exe)."
}

$sumsAsset = $release.assets | Where-Object { $_.name -eq 'SHA256SUMS.txt' } | Select-Object -First 1
if (-not $sumsAsset) {
    throw "Release $($release.tag_name) is missing SHA256SUMS.txt; refusing to execute an unverified installer."
}

$tempDir = Join-Path ([System.IO.Path]::GetTempPath()) ("axonweft-install-" + [Guid]::NewGuid().ToString('N'))
New-Item -ItemType Directory -Force -Path $tempDir | Out-Null

try {
    $installerPath = Join-Path $tempDir $setupAsset.name
    $sumsPath = Join-Path $tempDir 'SHA256SUMS.txt'

    Write-Host "Downloading $($setupAsset.name)..."
    Invoke-WebRequest -Uri $setupAsset.browser_download_url -OutFile $installerPath -Headers $headers
    Invoke-WebRequest -Uri $sumsAsset.browser_download_url -OutFile $sumsPath -Headers $headers

    $expectedLine = Get-Content -Path $sumsPath | Where-Object { $_ -match [regex]::Escape($setupAsset.name) } | Select-Object -First 1
    if (-not $expectedLine) {
        throw "No SHA-256 entry found for $($setupAsset.name) in SHA256SUMS.txt."
    }

    $expectedHash = ($expectedLine.Trim() -split '\s+')[0].ToLowerInvariant()
    $actualHash = (Get-FileHash -Path $installerPath -Algorithm SHA256).Hash.ToLowerInvariant()
    if ($actualHash -ne $expectedHash) {
        throw "SHA-256 verification failed for $($setupAsset.name). Expected $expectedHash, got $actualHash."
    }
    Write-Host "Verified SHA-256 ($actualHash)."
    Unblock-File -LiteralPath $installerPath -ErrorAction SilentlyContinue

    $procArgs = if ($Interactive) { @() } else { @('/S') }
    Write-Host "Installing Axonweft $($release.tag_name)..."
    $proc = if ($procArgs.Count -gt 0) {
        Start-Process -FilePath $installerPath -ArgumentList $procArgs -Wait -PassThru
    } else {
        Start-Process -FilePath $installerPath -Wait -PassThru
    }

    if ($proc.ExitCode -ne 0) {
        throw "Installer exited with code $($proc.ExitCode)."
    }

    Write-Host "Axonweft $($release.tag_name) installed successfully."
} finally {
    if (Test-Path $tempDir) {
        Remove-Item -Recurse -Force -Path $tempDir -ErrorAction SilentlyContinue
    }
}
