# Run with powershell -NoProfile -File tests/qa06-calistir.ps1.
param(
    [string] $SonucKlasoru = 'eksikler/QA-06-NIHAI-DENETIM/test-loglari/regresyon',
    [string] $Grup = 'qa04'
)

$ErrorActionPreference = 'Stop'
$kok = Split-Path -Parent $PSScriptRoot
$klasor = New-Item -ItemType Directory -Path (Join-Path $kok $SonucKlasoru) -Force
$log = Join-Path $klasor.FullName 'calistir.log'
$oncekiSonucKlasoru = $env:QA04_SONUC_KLASORU

try {
    $env:QA04_SONUC_KLASORU = $klasor.FullName
    node (Join-Path $PSScriptRoot 'qa04-calistir.mjs') $Grup --derle --check > $log
    $kod = $LASTEXITCODE
    Add-Content -LiteralPath $log -Value "EXIT=$kod"
    Get-Content -LiteralPath $log -Tail 8
} finally {
    $env:QA04_SONUC_KLASORU = $oncekiSonucKlasoru
}
exit $kod
