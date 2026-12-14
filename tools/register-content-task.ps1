# Registers the Windows Task Scheduler job for the daily content (video) period sheets
# ("B팀 콘텐츠 기간별 정리", every day 09:00, no window). Safe to run again: it replaces the old one.
$ErrorActionPreference = 'Stop'
$name = 'B팀 콘텐츠 기간별 정리'
$dir = Split-Path -Parent $PSScriptRoot
try {
  if (-not (Test-Path (Join-Path $dir 'data\content-jobs.json')) -and -not (Test-Path (Join-Path $dir 'collector\sheet-config.json'))) { throw 'collector\sheet-config.json 이 없습니다 (대시보드 웹 앱 주소와 토큰). README 2번을 먼저 해 주세요.' }
  $action = New-ScheduledTaskAction -Execute 'wscript.exe' -Argument ('//B //Nologo "' + $dir + '\tools\run-content-hidden.vbs"') -WorkingDirectory $dir
  $trigger = New-ScheduledTaskTrigger -Daily -At '09:00'
  $settings = New-ScheduledTaskSettingsSet -StartWhenAvailable -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries -ExecutionTimeLimit (New-TimeSpan -Hours 4) -MultipleInstances IgnoreNew
  Register-ScheduledTask -TaskName $name -Description '틱톡 All videos 최근 90일 -> 콘텐츠 시트, 대시보드의 모든 제품 (제품 탭 하나: 영상 목록 A~G + 당일/7일/30일/이번 달/60일/90일/월별 요약 I~Q). 매일 09:00. 로그: data\content-run.log' -Action $action -Trigger $trigger -Settings $settings -Force | Out-Null
  $i = Get-ScheduledTaskInfo -TaskName $name
  Write-Host ''
  Write-Host "등록 완료: $name" -ForegroundColor Green
  Write-Host "다음 실행: $($i.NextRunTime)"
} catch {
  Write-Host ''
  Write-Host "등록 실패: $($_.Exception.Message)" -ForegroundColor Red
}
