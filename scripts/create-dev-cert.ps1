param(
  [Parameter(Mandatory = $false)]
  [string]$HostName,
  [Parameter(Mandatory = $false)]
  [string]$OutputDirectory = (Get-Location).Path,
  [Parameter(Mandatory = $false)]
  [switch]$TrustCertificate
)

$ErrorActionPreference = "Stop"

if (-not (Test-Path $OutputDirectory)) {
  New-Item -ItemType Directory -Path $OutputDirectory | Out-Null
}

$pfxPath = Join-Path $OutputDirectory "local-cert.pfx"
$cerPath = Join-Path $OutputDirectory "local-cert.cer"
$pemCertPath = Join-Path $OutputDirectory "local-cert.pem"
$pemKeyPath = Join-Path $OutputDirectory "local-key.pem"

$cert = New-SelfSignedCertificate `
  -DnsName $HostName `
  -CertStoreLocation "cert:\CurrentUser\My" `
  -NotAfter (Get-Date).AddYears(1) `
  -FriendlyName "external-id-passkeys-dev-cert"

$passwordText = [Guid]::NewGuid().ToString("N")
$password = ConvertTo-SecureString -String $passwordText -AsPlainText -Force

Export-PfxCertificate -Cert $cert -FilePath $pfxPath -Password $password | Out-Null

$opensslCandidates = @(
  "C:\Program Files\Git\usr\bin\openssl.exe",
  "C:\Program Files\Git\mingw64\bin\openssl.exe",
  "openssl"
)

$openssl = $null
foreach ($candidate in $opensslCandidates) {
  if ($candidate -eq "openssl") {
    $resolved = Get-Command openssl -ErrorAction SilentlyContinue
    if ($resolved) { $openssl = $resolved.Source; break }
  } elseif (Test-Path $candidate) {
    $openssl = $candidate
    break
  }
}

if (-not $openssl) {
  throw "OpenSSL was not found. Install Git for Windows or OpenSSL and rerun the script."
}

& $openssl pkcs12 -in $pfxPath -out $pemCertPath -clcerts -nokeys -passin "pass:$passwordText" | Out-Null
& $openssl pkcs12 -in $pfxPath -out $pemKeyPath -nocerts -nodes -passin "pass:$passwordText" | Out-Null

if ($TrustCertificate) {
  Export-Certificate -Cert $cert -FilePath $cerPath | Out-Null
  $trustResult = & certutil.exe -user -addstore Root $cerPath 2>&1
  if ($LASTEXITCODE -ne 0) {
    Write-Warning "Could not import certificate into CurrentUser\\Root automatically."
    Write-Warning ($trustResult -join [Environment]::NewLine)
    Write-Warning "Import '$cerPath' manually to trust it in your browser."
  }
}

if (Test-Path $pfxPath) { Remove-Item -LiteralPath $pfxPath -Force }
if (Test-Path $cerPath) { Remove-Item -LiteralPath $cerPath -Force }

Write-Host "Created:"
Write-Host "  $pemCertPath"
Write-Host "  $pemKeyPath"
Write-Host ""
Write-Host "Set these in .env:"
Write-Host "  VITE_HTTPS_CERT=$pemCertPath"
Write-Host "  VITE_HTTPS_KEY=$pemKeyPath"
if (-not $TrustCertificate) {
  Write-Host ""
  Write-Host "Tip: rerun with -TrustCertificate to import into CurrentUser\\Root."
}
