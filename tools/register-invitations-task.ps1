# Registers the Windows Task Scheduler job for the weekly invitation tabs + 제품주간트래킹
# ("B팀 초대장 주간", every Monday 08:00, no window). Safe to run again: it replaces the old one.
$ErrorActionPreference = 'Stop'
$name = 'B팀 초대장 주간'
$dir = Split-Path -Parent $PSScriptRoot
try {
  if (-not (Test-Path (Join-Path $dir 'data\invitation-jobs.json'))) { throw 'data\invitation-jobs.json 이 없습니다. collector\invitation-jobs.example.json 을 복사해 시트 ID와 탭 gid를 넣으세요.' }
  $action = New-ScheduledTaskAction -Execute 'wscript.exe' -Argument ('//B //Nologo "' + $dir + '\tools\run-invitations-hidden.vbs"') -WorkingDirectory $dir
  $trigger = New-ScheduledTaskTrigger -Weekly -DaysOfWeek Monday -At '08:00'
  $settings = New-ScheduledTaskSettingsSet -StartWhenAvailable -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries -ExecutionTimeLimit (New-TimeSpan -Hours 5) -MultipleInstances IgnoreNew
  Register-ScheduledTask -TaskName $name -Description '제품별 틱톡 초대장 -> 초대장 탭 (전부 새로 기입) -> 제품주간트래킹 탭 총 초대수/수락수. 매주 월요일 08:00. 로그: data\invitations-run.log' -Action $action -Trigger $trigger -Settings $settings -Force | Out-Null
  $i = Get-ScheduledTaskInfo -TaskName $name
  Write-Host ''
  Write-Host "등록 완료: $name" -ForegroundColor Green
  Write-Host "다음 실행: $($i.NextRunTime)"
} catch {
  Write-Host ''
  Write-Host "등록 실패: $($_.Exception.Message)" -ForegroundColor Red
}
