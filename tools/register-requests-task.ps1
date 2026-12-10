# Registers the Windows Task Scheduler job that picks up products added on the dashboard's admin page
# ("B팀 매출 대시보드 제품 추가 확인", every 2 minutes, no window). Safe to run again: it replaces the old one.
$ErrorActionPreference = 'Stop'
$name = 'B팀 매출 대시보드 제품 추가 확인'
$dir = Split-Path -Parent $PSScriptRoot
try {
  $action = New-ScheduledTaskAction -Execute 'wscript.exe' -Argument ('//B //Nologo "' + $dir + '\tools\run-requests-hidden.vbs"') -WorkingDirectory $dir
  $trigger = New-ScheduledTaskTrigger -Once -At (Get-Date).AddMinutes(1) -RepetitionInterval (New-TimeSpan -Minutes 2) -RepetitionDuration (New-TimeSpan -Days 3650)
  $settings = New-ScheduledTaskSettingsSet -StartWhenAvailable -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries -ExecutionTimeLimit (New-TimeSpan -Minutes 30) -MultipleInstances IgnoreNew
  Register-ScheduledTask -TaskName $name -Description '대시보드 관리자 페이지에서 추가한 제품을 2분마다 확인해 틱톡샵에서 90일 데이터를 가져옴. 로그: data\requests.log' -Action $action -Trigger $trigger -Settings $settings -Force | Out-Null
  $i = Get-ScheduledTaskInfo -TaskName $name
  Write-Host ''
  Write-Host "등록 완료: $name" -ForegroundColor Green
  Write-Host "처음 실행: $($i.NextRunTime) 부터 2분마다"
} catch {
  Write-Host ''
  Write-Host "등록 실패: $($_.Exception.Message)" -ForegroundColor Red
}
