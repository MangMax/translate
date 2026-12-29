# Keep the optional nightly compiler local to this project.
[CmdletBinding()]
param([switch]$WithSmall)
$ErrorActionPreference = 'Stop'
$previous = $env:RUSTUP_HOME
Push-Location (Join-Path $PSScriptRoot '..')
try {
    $base = (New-Item -ItemType Directory -Force .nsh).FullName
    # MSVC link.exe hits MAX_PATH (260) on rustlib/*.rlib when the repo lives under a deep path (e.g. git worktrees).
    $tcRoot = Join-Path $base 'ocr-toolchain'
    if ($tcRoot.Length -gt 85 -and $env:LOCALAPPDATA) {
        $tcRoot = Join-Path $env:LOCALAPPDATA 'translate-ocr-tc'
    }
    $env:RUSTUP_HOME = $tcRoot
    $toolchain = 'nightly-2026-09-08'
    $rev = '3a9d9215c132d5a9f9a0232e7f8fec659e7dd5a3'
    $lib = ".nsh/ocr-src/simd-paddle-ocr-rs-$rev"
    function Get-VerifiedFile($url, $file, $hash) {
        if (!(Test-Path -LiteralPath $file)) {
            Invoke-WebRequest -Uri $url -OutFile $file -TimeoutSec 180
        }
        if ((Get-FileHash -LiteralPath $file -Algorithm SHA256).Hash -ne $hash) {throw "Unexpected hash for $file"}
    }
    Get-VerifiedFile "https://codeload.github.com/mg-chao/simd-paddle-ocr-rs/zip/$rev" '.nsh/ocr-lib.zip' '45216526645BC551EE20642DEB7446FE86EA04D2CCA1F1F8CDA96DBB835D14A6'
    if (!(Test-Path -LiteralPath "$lib/Cargo.toml")) {Expand-Archive .nsh/ocr-lib.zip .nsh/ocr-src}
    New-Item -ItemType Directory -Force .nsh/ocr | Out-Null
    foreach ($entry in (Get-Content -Raw ext/ocr-worker/models.json | ConvertFrom-Json)) {
        if (!$WithSmall -and $entry.name -notlike '*_tiny.onnx') { continue }
        Get-VerifiedFile $entry.url ".nsh/ocr/$($entry.name)" $entry.sha256
    }
    if (!(Test-Path "$env:RUSTUP_HOME/toolchains/$toolchain-*/bin/rustc.exe")) {
        rustup toolchain install $toolchain --profile minimal --no-self-update
        if ($LASTEXITCODE) {throw 'Cannot prepare OCR compiler'}
    }
    cargo "+$toolchain" build --locked --release --manifest-path ext/ocr-worker/Cargo.toml
    if ($LASTEXITCODE) {throw 'OCR compilation failed'}
    Copy-Item -LiteralPath ext/ocr-worker/target/release/translate-ocr.exe -Destination .nsh/ocr/ -Force
    New-Item -ItemType Directory -Force .nsh/ocr/licenses | Out-Null
    Copy-Item -Path "$lib/licenses/*","$lib/LICENSE","$lib/NOTICE","ext/ocr-worker/models.txt" -Destination .nsh/ocr/licenses -Force
} finally {
    $env:RUSTUP_HOME=$previous
    Pop-Location
}
