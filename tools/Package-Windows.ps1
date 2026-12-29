[CmdletBinding()]
param([switch]$ReuseRunner)
$ErrorActionPreference='Stop'
Push-Location (Join-Path $PSScriptRoot '..')
try {
    & ./tools/Build-Ocr.ps1
    $out = '.nsh/release-1.2.2'
    $name = (Get-Content -Raw -Encoding UTF8 nsh.json | ConvertFrom-Json).name
    if ($ReuseRunner) {
        # Only use for UI or worker changes with a matching, already packaged Windows host.
        $hostPath = Get-Item -LiteralPath "$out/$name/$name.exe"
        $native = @(Get-ChildItem -LiteralPath ext/app-native/src -Recurse -File)
        $native += Get-Item -LiteralPath ext/app-native/Cargo.toml,ext/app-native/Cargo.lock,ext/ocr-worker/models.json,nsh.json
        $changed = $native | Where-Object LastWriteTimeUtc -gt $hostPath.LastWriteTimeUtc
        if ($changed) {throw 'Native code changed. Build the complete Windows package.'}
        nsh build --release -o .nsh/quick
        if ($LASTEXITCODE) {throw 'Cannot build UI'}
        Copy-Item -LiteralPath .nsh/quick/bundle.nshc -Destination "$out/$name/nsh/bundle.nshc" -Force
    } else {
        nsh package --target windows --out $out
        if ($LASTEXITCODE) {throw 'Cannot package Windows host'}
    }
    $folder = "$out/$name/ocr"
    New-Item -ItemType Directory -Path $folder -Force | Out-Null
    $manifest = Get-Content -Raw ext/ocr-worker/models.json | ConvertFrom-Json
    foreach ($entry in $manifest) {
        if ($entry.name -like '*_tiny.onnx') {
            Copy-Item -LiteralPath ".nsh/ocr/$($entry.name)" -Destination $folder -Force
        } elseif (Test-Path -LiteralPath "$folder/$($entry.name)") {
            # Clean only known generated model files when reusing an older output directory.
            $old = "$folder/$($entry.name)"
            if ((Get-FileHash -LiteralPath $old).Hash -ne $entry.sha256) { throw "Unexpected model in output: $old" }
            Remove-Item -LiteralPath $old
        }
    }
    Copy-Item -LiteralPath '.nsh/ocr/translate-ocr.exe' -Destination $folder -Force
    New-Item -ItemType Directory -Path "$folder/licenses" -Force | Out-Null
    Copy-Item -Path '.nsh/ocr/licenses/*' -Destination "$folder/licenses" -Force
    Add-Type -AssemblyName System.IO.Compression
    Add-Type -AssemblyName System.IO.Compression.FileSystem
    $outPath = (Resolve-Path $out).Path
    $rootDir = (Resolve-Path "$out/$name").Path
    $staging = Join-Path $outPath ("package-"+[guid]::NewGuid()+".zip")
    $archive = [IO.Compression.ZipFile]::Open($staging, [IO.Compression.ZipArchiveMode]::Create)
    try {
        foreach ($file in Get-ChildItem -LiteralPath $rootDir -Recurse -File) {
            $rel = $file.FullName.Substring($rootDir.Length + 1).Replace('\', '/')
            [IO.Compression.ZipFileExtensions]::CreateEntryFromFile($archive, $file.FullName, "$name/$rel", [IO.Compression.CompressionLevel]::Optimal) | Out-Null
        }
    } finally { $archive.Dispose() }
    Move-Item -LiteralPath $staging -Destination "$out/$name.zip" -Force
    $result = & ./tools/Test-Package.ps1 -Output $out
    [IO.File]::WriteAllText((Join-Path $outPath "$name.zip.sha256"), ($result.SHA256.ToLowerInvariant()+"  $name.zip`n"), [Text.UTF8Encoding]::new($false))
    $result
} finally { Pop-Location }
