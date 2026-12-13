<#
    One-time local trust helper for the Cresmar Mat-an Axonweft developer code-signing certificate.
    Exports the public certificate (no private key) from Cert:\CurrentUser\My and imports it into
    Cert:\CurrentUser\TrustedPublisher and Cert:\CurrentUser\Root so Windows displays
    "Verified publisher: Cresmar Mat-an" without an Unknown Publisher warning on this PC.
    Windows will display its standard confirmation prompt before adding to Trusted Root.
#>
[CmdletBinding()]
param()

$ErrorActionPreference = 'Stop'
$publisherSubject = 'CN=Cresmar Mat-an'
$minValid = (Get-Date).AddDays(7)

$cert = Get-ChildItem -Path 'Cert:\CurrentUser\My' -CodeSigningCert -ErrorAction SilentlyContinue |
    Where-Object { $_.Subject -eq $publisherSubject -and $_.HasPrivateKey -and $_.NotAfter -gt $minValid } |
    Sort-Object NotAfter -Descending |
    Select-Object -First 1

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

$tmpCer = Join-Path ([System.IO.Path]::GetTempPath()) 'Cresmar-Mat-an-CodeSigning.cer'
try {
    Export-Certificate -Cert $cert -FilePath $tmpCer -Force | Out-Null
    Import-Certificate -FilePath $tmpCer -CertStoreLocation 'Cert:\CurrentUser\TrustedPublisher' | Out-Null
    Import-Certificate -FilePath $tmpCer -CertStoreLocation 'Cert:\CurrentUser\Root' | Out-Null
    Write-Host "Trusted publisher certificate $publisherSubject ($($cert.Thumbprint)) for current Windows user."
} finally {
    if (Test-Path -LiteralPath $tmpCer) {
        Remove-Item -LiteralPath $tmpCer -Force -ErrorAction SilentlyContinue
    }
}
