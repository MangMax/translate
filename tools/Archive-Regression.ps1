# Archive selected historical probes locally. Never run them or put screenshots in Git.
[CmdletBinding()]
param()
$ErrorActionPreference = 'Stop'
$project = (Get-Item -LiteralPath (Join-Path $PSScriptRoot '..')).FullName
$root = Split-Path -Parent $project
$archive = Join-Path $root '_audit-archive\yiguang-1.1'
$groups = [ordered]@{
    'display' = @('dpicheck.py','dpitest.py','t125_edges.py')
    'keyboard' = @('test_hotkey.py','t125_esc.py')
    'controls' = @('t126_audit.py','t126_scan.py','t126_strip.py')
    'reference' = @('pt_verify.py','pt_crossfade_test.py')
    'visual' = @('cmp-combo-final.png','combo_open_test.png','combo-final2.png','yiguang\combo-final.png','yiguang\combo-pilltest.png','yiguang\r27-framed.png')
}
$manifest = foreach ($group in $groups.Keys) {
    $folder = Join-Path $archive $group
    New-Item -ItemType Directory -Force -Path $folder | Out-Null
    foreach ($name in $groups[$group]) {
        $path = Join-Path $root $name
        if (-not (Test-Path -LiteralPath $path -PathType Leaf)) { continue }
        $digest = (Get-FileHash -LiteralPath $path -Algorithm SHA256).Hash
        $copy = Join-Path $folder ($digest.Substring(0,12) + '-' + (Split-Path -Leaf $name))
        if (-not (Test-Path -LiteralPath $copy)) {
            Copy-Item -LiteralPath $path -Destination $copy
        }
        if ((Get-FileHash -LiteralPath $copy -Algorithm SHA256).Hash -ne $digest) {
            throw "Archive verification failed for $name"
        }
        [PSCustomObject]@{ Group=$group; Original=$name; Archived=(Split-Path -Leaf $copy); SHA256=$digest }
    }
}
if ($manifest) {
    $manifest | Export-Csv -Encoding UTF8 -LiteralPath (Join-Path $archive 'manifest.csv')
    $manifest | Group-Object Group | Select-Object Name,Count
}
