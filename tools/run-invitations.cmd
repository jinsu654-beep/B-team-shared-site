@echo off
rem Weekly invitation tabs + 제품주간트래킹 (Windows Task Scheduler: "B팀 초대장 주간", Mondays 08:00).
chcp 65001 >nul
cd /d "%~dp0.."
if not exist data mkdir data
echo ==== %date% %time% ==== >> data\invitations-run.log
set "NODE=C:\Users\user\AppData\Local\Microsoft\WinGet\Packages\OpenJS.NodeJS.LTS_Microsoft.Winget.Source_8wekyb3d8bbwe\node-v24.16.0-win-x64\node.exe"
if not exist "%NODE%" set "NODE=node"
"%NODE%" --no-deprecation collector\invitations-weekly.mjs >> data\invitations-run.log 2>&1
