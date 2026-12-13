<#
    Axonweft Windows Authenticode signing helper invoked by Tauri bundle.windows.signCommand.
    Uses a CI PFX certificate when WINDOWS_CERTIFICATE_PFX_BASE64 is supplied; otherwise
    reuses or creates a local code-signing certificate for CN=Cresmar Mat-an in
    Cert:\CurrentUser\My and signs with SHA-256 via signtool.exe (or Set-AuthenticodeSignature).
#>
[CmdletBinding()]
param(
    [Parameter(Mandatory = $true, Position = 0)]
    [string]$FilePath
)

$ErrorActionPreference = 'Stop'

if (-not (Test-Path -LiteralPath $FilePath)) {
    throw "Signing target does not exist: $FilePath"
}

$target = (Resolve-Path -LiteralPath $FilePath).Path
$publisherSubject = 'CN=Cresmar Mat-an'
$timestampUrl = 'http://timestamp.digicert.com'

function Find-SignTool {
    $cmd = Get-Command signtool.exe -ErrorAction SilentlyContinue
    if ($cmd) {
        return $cmd.Source
    }
    $kitsRoot = 'C:\Program Files (x86)\Windows Kits\10\bin'
    if (Test-Path -LiteralPath $kitsRoot) {
        $found = Get-ChildItem -LiteralPath $kitsRoot -Directory -ErrorAction SilentlyContinue |
            Sort-Object Name -Descending |
            ForEach-Object { Join-Path $_.FullName 'x64\signtool.exe' } |
            Where-Object { Test-Path -LiteralPath $_ } |
            Select-Object -First 1
        if ($found) {
            return $found
        }
    }
    return $null
}

$signtool = Find-SignTool

if (-not [string]::IsNullOrWhiteSpace($env:WINDOWS_CERTIFICATE_PFX_BASE64)) {
    $tmpPfx = Join-Path ([System.IO.Path]::GetTempPath()) ("axonweft-sign-" + [Guid]::NewGuid().ToString('N') + '.pfx')
    try {
        $pfxBytes = [Convert]::FromBase64String($env:WINDOWS_CERTIFICATE_PFX_BASE64.Trim())
        [System.IO.File]::WriteAllBytes($tmpPfx, $pfxBytes)
        $pfxPassword = if ($null -ne $env:WINDOWS_CERTIFICATE_PASSWORD) { $env:WINDOWS_CERTIFICATE_PASSWORD } else { '' }

        if ($signtool) {
            $signArgs = @('sign', '/f', $tmpPfx, '/fd', 'SHA256', '/tr', $timestampUrl, '/td', 'SHA256')
            if ($pfxPassword.Length -gt 0) {
                $signArgs += @('/p', $pfxPassword)
            }
            $signArgs += $target
            & $signtool @signArgs | Out-Host
            if ($LASTEXITCODE -ne 0) {
                $fallbackArgs = @('sign', '/f', $tmpPfx, '/fd', 'SHA256')
                if ($pfxPassword.Length -gt 0) {
                    $fallbackArgs += @('/p', $pfxPassword)
                }
                $fallbackArgs += $target
                & $signtool @fallbackArgs | Out-Host
                if ($LASTEXITCODE -ne 0) {
                    throw "signtool.exe failed with exit code $LASTEXITCODE for $target"
                }
            }
        } else {
            $flags = [System.Security.Cryptography.X509Certificates.X509KeyStorageFlags]::Exportable
            $certObj = New-Object System.Security.Cryptography.X509Certificates.X509Certificate2($tmpPfx, $pfxPassword, $flags)
            $sig = Set-AuthenticodeSignature -LiteralPath $target -Certificate $certObj -HashAlgorithm SHA256
            if ($null -eq $sig.SignerCertificate) {
                throw "Set-AuthenticodeSignature failed for $target"
            }
        }
    } finally {
        if (Test-Path -LiteralPath $tmpPfx) {
            Remove-Item -LiteralPath $tmpPfx -Force -ErrorAction SilentlyContinue
        }
    }
} else {
    $cert = $null
    if (-not [string]::IsNullOrWhiteSpace($env:WINDOWS_CERTIFICATE_THUMBPRINT)) {
        $thumb = $env:WINDOWS_CERTIFICATE_THUMBPRINT.Trim()
        $cert = Get-ChildItem -Path 'Cert:\CurrentUser\My' -CodeSigningCert -ErrorAction SilentlyContinue |
            Where-Object { $_.Thumbprint -ieq $thumb -and $_.HasPrivateKey } |
            Select-Object -First 1
        if (-not $cert) {
            $cert = Get-ChildItem -Path 'Cert:\LocalMachine\My' -CodeSigningCert -ErrorAction SilentlyContinue |
                Where-Object { $_.Thumbprint -ieq $thumb -and $_.HasPrivateKey } |
                Select-Object -First 1
        }
    }

    if (-not $cert) {
        $minValid = (Get-Date).AddDays(7)
        $cert = Get-ChildItem -Path 'Cert:\CurrentUser\My' -CodeSigningCert -ErrorAction SilentlyContinue |
            Where-Object { $_.Subject -eq $publisherSubject -and $_.HasPrivateKey -and $_.NotAfter -gt $minValid } |
            Sort-Object NotAfter -Descending |
            Select-Object -First 1
    }

    if (-not $cert) {
        $cert = New-SelfSignedCertificate `
            -Type CodeSigningCert `
            -Subject $publisherSubject `
            -FriendlyName 'Cresmar Mat-an (Axonweft Code Signing)' `
            -CertStoreLocation 'Cert:\CurrentUser\My' `
            -HashAlgorithm 'SHA256' `
            -KeyLength 2048 `
            -NotAfter (Get-Date).AddYears(5)
    }

    $repoRoot = Split-Path -Parent $PSScriptRoot
    $releaseDir = Join-Path $repoRoot 'src-tauri\target\release'
    if (Test-Path -LiteralPath $releaseDir) {
        $cerPath = Join-Path $releaseDir 'Cresmar-Mat-an-CodeSigning.cer'
        if (-not (Test-Path -LiteralPath $cerPath)) {
            Export-Certificate -Cert $cert -FilePath $cerPath -Force | Out-Null
        }
    }

    if ($signtool) {
        & $signtool sign /fd SHA256 /sha1 $cert.Thumbprint /tr $timestampUrl /td SHA256 $target | Out-Host
        if ($LASTEXITCODE -ne 0) {
            & $signtool sign /fd SHA256 /sha1 $cert.Thumbprint $target | Out-Host
            if ($LASTEXITCODE -ne 0) {
                throw "signtool.exe failed with exit code $LASTEXITCODE for $target"
            }
        }
    } else {
        $sig = Set-AuthenticodeSignature -LiteralPath $target -Certificate $cert -HashAlgorithm SHA256
        if ($null -eq $sig.SignerCertificate) {
            throw "Set-AuthenticodeSignature failed for $target"
        }
    }
}

$verified = Get-AuthenticodeSignature -LiteralPath $target
if ($null -eq $verified.SignerCertificate) {
    throw "Authenticode signature missing after signing $target (Status=$($verified.Status))"
}
Write-Host "Signed $target with $($verified.SignerCertificate.Subject) (Thumbprint=$($verified.SignerCertificate.Thumbprint))"
exit 0
