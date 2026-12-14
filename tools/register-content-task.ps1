# Registers the Windows Task Scheduler job for the daily content (video) period sheets
# ("B팀 콘텐츠 기간별 정리", every day 08:30, no window). Safe to run again: it replaces the old one.
$ErrorActionPreference = 'Stop'
$name = 'B팀 콘텐츠 기간별 정리'
$dir = Split-Path -Parent $PSScriptRoot
try {
  if (-not (Test-Path (Join-Path $dir 'data\content-jobs.json'))) { throw 'data\content-jobs.json 이 없습니다. collector\content-jobs.example.json 을 복사해 시트 ID와 탭 gid를 넣으세요.' }
  $action = New-ScheduledTaskAction -Execute 'wscript.exe' -Argument ('//B //Nologo "' + $dir + '\tools\run-content-hidden.vbs"') -WorkingDirectory $dir
  $trigger = New-ScheduledTaskTrigger -Daily -At '08:30'
  $settings = New-ScheduledTaskSettingsSet -StartWhenAvailable -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries -ExecutionTimeLimit (New-TimeSpan -Hours 2) -MultipleInstances IgnoreNew
  Register-ScheduledTask -TaskName $name -Description '틱톡 All videos 최근 90일 -> 콘텐츠 시트 (제품 탭 하나: 영상 목록 A~G + 당일/7일/30일/이번 달/60일/90일/월별 요약 I~Q). 매일 08:30. 로그: data\content-run.log' -Action $action -Trigger $trigger -Settings $settings -Force | Out-Null
  $i = Get-ScheduledTaskInfo -TaskName $name
  Write-Host ''
  Write-Host "등록 완료: $name" -ForegroundColor Green
  Write-Host "다음 실행: $($i.NextRunTime)"
} catch {
  Write-Host ''
  Write-Host "등록 실패: $($_.Exception.Message)" -ForegroundColor Red
}
