# Puts 「B팀 관리제품 자동화」 (tools\run-app-hidden.vbs) on the desktop and in the Start menu. Safe to run again.
$ErrorActionPreference = 'Stop'
$dir = Split-Path -Parent $PSScriptRoot
$name = 'B팀 관리제품 자동화'
try {
  $sh = New-Object -ComObject WScript.Shell
  $desktop = [Environment]::GetFolderPath('Desktop')
  # a desktop kept in OneDrive is shown on the other PC too, where this folder may be somewhere else: name the PC
  $onDesktop = if ($env:OneDrive -and $desktop.StartsWith($env:OneDrive, 'OrdinalIgnoreCase')) { "$name ($env:COMPUTERNAME)" } else { $name }
  foreach ($file in @((Join-Path $desktop "$onDesktop.lnk"), (Join-Path ([Environment]::GetFolderPath('Programs')) "$name.lnk"))) {
    $link = $sh.CreateShortcut($file)
    $link.TargetPath = Join-Path $env:WINDIR 'System32\wscript.exe'
    $link.Arguments = '//B //Nologo "' + $dir + '\tools\run-app-hidden.vbs"'
    $link.WorkingDirectory = $dir
    $link.IconLocation = $dir + '\app\icon.ico,0'
    $link.Description = '매출 · 콘텐츠 · 초대/수락 수 자동화 상태와 설정'
    $link.Save()
  }
  Write-Host "설치 완료: 바탕화면 「$onDesktop」 아이콘과 시작 메뉴 「$name」" -ForegroundColor Green
} catch {
  Write-Host "설치 실패: $($_.Exception.Message)" -ForegroundColor Red
  exit 1
}
