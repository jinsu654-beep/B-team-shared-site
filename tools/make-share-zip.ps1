# Makes a zip of this folder that is safe to hand to a teammate:
# leaves out the sheet token (collector\sheet-config.json), collected data and logs (data\),
# installed packages (node_modules\), Claude settings (.claude\) and earlier zips (배포\).
# Output: 배포\B팀_매출대시보드_YYYYMMDD.zip
$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent $PSScriptRoot
$outDir = Join-Path $root '배포'
New-Item -ItemType Directory -Force -Path $outDir | Out-Null
$zip = Join-Path $outDir ('B팀_매출대시보드_' + (Get-Date -Format 'yyyyMMdd') + '.zip')
if (Test-Path $zip) { Remove-Item $zip -Force }

$skipDirs  = @('data', 'node_modules', '.claude', '배포', '.git')
$skipFiles = @('collector\sheet-config.json', 'sheet')

Add-Type -AssemblyName System.IO.Compression, System.IO.Compression.FileSystem
$archive = [System.IO.Compression.ZipFile]::Open($zip, 'Create', [System.Text.Encoding]::UTF8)
$count = 0
try {
  Get-ChildItem -Path $root -Recurse -File -Force | ForEach-Object {
    $rel = $_.FullName.Substring($root.Length + 1)
    $top = $rel.Split('\')[0]
    if ($skipDirs -contains $top) { return }
    if ($skipFiles -contains $rel) { return }
    if ($_.Name -like '*.log' -or $_.Name -like '*.jsonl') { return }
    [System.IO.Compression.ZipFileExtensions]::CreateEntryFromFile($archive, $_.FullName, $rel.Replace('\', '/')) | Out-Null
    $count++
  }
} finally {
  $archive.Dispose()
}
Write-Host ''
Write-Host "완료: 파일 $count 개 -> $zip" -ForegroundColor Green
Write-Host '토큰(sheet-config.json), 수집 데이터·로그(data), 로그인 정보는 들어 있지 않습니다.'
Write-Host '받는 사람은 README.md 의 "새 PC에 수집기 설치" 순서를 따르면 됩니다.'
