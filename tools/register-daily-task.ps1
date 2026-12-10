# Registers the Windows Task Scheduler job for the daily collection
# ("B팀 매출 대시보드 수집", every day 15:00, no window). Safe to run again: it replaces the old one.
$ErrorActionPreference = 'Stop'
$name = 'B팀 매출 대시보드 수집'
$dir = Split-Path -Parent $PSScriptRoot
try {
  $action = New-ScheduledTaskAction -Execute 'wscript.exe' -Argument ('//B //Nologo "' + $dir + '\tools\run-daily-hidden.vbs"') -WorkingDirectory $dir
  $trigger = New-ScheduledTaskTrigger -Daily -At '15:00'
  $settings = New-ScheduledTaskSettingsSet -StartWhenAvailable -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries -ExecutionTimeLimit (New-TimeSpan -Hours 1) -MultipleInstances IgnoreNew
  Register-ScheduledTask -TaskName $name -Description '틱톡샵 Seller Center(미국·영국·독일, Chrome 나라별 프로필) 최근 14일 -> 담당품목 매출 대시보드 시트. 매일 15:00. 로그: data\sync-run.log' -Action $action -Trigger $trigger -Settings $settings -Force | Out-Null
  $i = Get-ScheduledTaskInfo -TaskName $name
  Write-Host ''
  Write-Host "등록 완료: $name" -ForegroundColor Green
  Write-Host "다음 실행: $($i.NextRunTime)"
} catch {
  Write-Host ''
  Write-Host "등록 실패: $($_.Exception.Message)" -ForegroundColor Red
}
