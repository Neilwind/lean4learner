# Maintainer task only. The released game never installs or downloads Node.
[CmdletBinding()]
param()
$ErrorActionPreference = 'Stop'

# https://nodejs.org/en/blog/release/v22.24.0
# https://nodejs.org/dist/v22.24.0/SHASUMS256.txt
$version = 'v22.24.0'
$zipHash = '4263b6f719b291ceec663d4416100e745429f3981e76eb97d362409e635e3366'
$exeHash = 'f691be7921d1e32d13307f3ed4ef16958d2ea36b69586c5a51043cbd220ca825'
$name = "node-${version}-win-x64"
$out = Join-Path (Split-Path $PSScriptRoot -Parent) '.tmp\portable-node'
$cache = Join-Path $out 'cache'
$zip = Join-Path $cache "$name.zip"
$node = Join-Path $out 'node.exe'
New-Item -ItemType Directory -Path $cache -Force | Out-Null

if (!(Test-Path -LiteralPath $zip -PathType Leaf) -or (Get-FileHash -LiteralPath $zip -Algorithm SHA256).Hash -ne $zipHash) {
    $url = "https://nodejs.org/dist/$version/$name.zip"
    & curl.exe --fail --silent --show-error --location --proto '=https' --retry 2 --output $zip $url
    if ($LASTEXITCODE -ne 0) { throw "Failed to download $url" }
}
if ((Get-FileHash -LiteralPath $zip -Algorithm SHA256).Hash -ne $zipHash) {
    throw "Node archive checksum mismatch. Verify $zip against the official release."
}

Add-Type -AssemblyName System.IO.Compression.FileSystem
$package = [System.IO.Compression.ZipFile]::OpenRead($zip)
try {
    [System.IO.Compression.ZipFileExtensions]::ExtractToFile($package.GetEntry("$name/node.exe"), $node, $true)
    [System.IO.Compression.ZipFileExtensions]::ExtractToFile($package.GetEntry("$name/LICENSE"), (Join-Path $out 'NODE-LICENSE.txt'), $true)
} finally {
    $package.Dispose()
}
if ((Get-FileHash -LiteralPath $node -Algorithm SHA256).Hash -ne $exeHash) {
    throw 'Unexpected Node executable checksum.'
}
$identity = & $node -p "[process.version, process.platform, process.arch].join(' ')"
if ($LASTEXITCODE -ne 0 -or $identity -ne "$version win32 x64") { throw "Unexpected Node identity: $identity" }
Write-Output "Verified Node.js $identity in $out."
