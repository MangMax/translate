# Verify the portable build without starting the app or accessing user storage.
[CmdletBinding()]
param([string]$Output = (Join-Path $PSScriptRoot '..\.nsh\release-1.1'))
$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.IO.Compression.FileSystem
$config = Get-Content -Raw -Encoding UTF8 -LiteralPath (Join-Path $PSScriptRoot '..\nsh.json') | ConvertFrom-Json
$base = (Resolve-Path -LiteralPath $Output).Path
$name = $config.name
$exe = Get-Item -LiteralPath (Join-Path $base "$name\$name.exe")
$version = "$($config.version).$($config.build)"
if ($exe.VersionInfo.FileVersion -ne $version) { throw 'Unexpected executable version' }
$app = Get-Content -Raw -Encoding UTF8 -LiteralPath (Join-Path $base "$name\nsh\app.json") | ConvertFrom-Json
if ($app.id -ne $config.id -or $app.version -ne $config.version -or $app.name -ne $name) {
    throw 'Unexpected bundle metadata'
}
$path = Join-Path $base "$name.zip"
$zip = [IO.Compression.ZipFile]::OpenRead($path)
try {
    $files = @($zip.Entries | Where-Object { $_.Name })
    $expected = @("$name/$name.exe", "$name/nsh/app.json", "$name/nsh/bundle.nshc", "$name/nsh/icon.ico")
    if ($files.Count -ne $expected.Count) { throw 'Unexpected file count in package' }
    foreach ($key in $expected) {
        $entry = $zip.GetEntry($key)
        if (-not $entry -or $entry.Length -le 0) { throw "Missing $key" }
        $stream = $entry.Open()
        try {
            $packed = (Get-FileHash -InputStream $stream -Algorithm SHA256).Hash
        } finally {
            $stream.Dispose()
        }
        $disk = (Get-FileHash -LiteralPath (Join-Path $base $key) -Algorithm SHA256).Hash
        if ($packed -ne $disk) { throw "Mismatch in $key" }
    }
} finally {
    $zip.Dispose()
}
[PSCustomObject]@{
    Version = $version
    Files = $files.Count
    Zip = $path
    SHA256 = (Get-FileHash -LiteralPath $path -Algorithm SHA256).Hash
}
