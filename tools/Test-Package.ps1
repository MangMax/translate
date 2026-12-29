# Verify the portable build without starting the app or accessing user storage.
[CmdletBinding()]
param([string]$Output = '')
$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.IO.Compression.FileSystem
$config = Get-Content -Raw -Encoding UTF8 -LiteralPath (Join-Path $PSScriptRoot '..\nsh.json') | ConvertFrom-Json
if (-not $Output) {
    $Output = Join-Path $PSScriptRoot "..\.nsh\release-$($config.version)"
}
$base = (Resolve-Path -LiteralPath $Output).Path
$name = $config.name
$exe = Get-Item -LiteralPath (Join-Path $base "$name\$name.exe")
$version = "$($config.version).$($config.build)"
if ($exe.VersionInfo.FileVersion -ne $version) { throw 'Unexpected executable version' }
$app = Get-Content -Raw -Encoding UTF8 -LiteralPath (Join-Path $base "$name\nsh\app.json") | ConvertFrom-Json
if ($app.id -ne $config.id -or $app.version -ne $config.version -or $app.name -ne $name) {
    throw 'Unexpected bundle metadata'
}
$archiveName = "translate-$($config.version)-windows-x86_64.zip"
$path = Join-Path $base $archiveName
if (-not (Test-Path -LiteralPath $path)) {
    $path = Join-Path $base "$name.zip"
}
$zip = [IO.Compression.ZipFile]::OpenRead($path)
try {
    $files = @($zip.Entries | Where-Object { $_.Name })
    $expected = @("$name/$name.exe", "$name/nsh/app.json", "$name/nsh/bundle.nshc", "$name/nsh/icon.ico")
    if ($config.updater) {
        $expected += "$name/nsh/assets/nsh-updater.json"
        $updaterCfg = Get-Content -Raw -Encoding UTF8 -LiteralPath (Join-Path $base "$name\nsh\assets\nsh-updater.json") | ConvertFrom-Json
        if ($updaterCfg.id -ne $config.id -or $updaterCfg.version -ne $config.version -or $updaterCfg.github -ne $config.updater.github -or $updaterCfg.publicKey -ne $config.updater.publicKey) {
            throw 'Unexpected nsh-updater.json metadata'
        }
    }
    $manifest = Get-Content -Raw -LiteralPath (Join-Path $PSScriptRoot '..\ext\ocr-worker\models.json') | ConvertFrom-Json
    $expected += "$name/ocr/translate-ocr.exe"
    $bundled = @($manifest | Where-Object { $_.name -like '*_tiny.onnx' })
    if ($bundled.Count -ne 2 -or ($files | Where-Object { $_.Name -like '*_small.onnx' })) {
        throw 'The package must only ship the Tiny detector and recognizer'
    }
    foreach ($model in $bundled) {
        $expected += "$name/ocr/$($model.name)"
        if ((Get-FileHash -LiteralPath (Join-Path $base "$name/ocr/$($model.name)")).Hash -ne $model.sha256) {
            throw "Model checksum mismatch"
        }
    }
    foreach ($license in @("LICENSE","NOTICE","amd-win-libm-MIT.txt","dotnet-runtime-MIT.txt","numpy.txt","opencv-calipers.txt","README.md","x86-simd-sort.txt","models.txt")) {
        $expected += "$name/ocr/licenses/$license"
    }
    if ($files.Count -ne $expected.Count) { throw "Unexpected file count in package: got $($files.Count), expected $($expected.Count)" }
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
