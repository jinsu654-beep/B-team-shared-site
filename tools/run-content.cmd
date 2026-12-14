@echo off
rem Daily TikTok All videos -> period sheets (Windows Task Scheduler: "B팀 콘텐츠 기간별 정리", 08:30).
chcp 65001 >nul
cd /d "%~dp0.."
if not exist data mkdir data
echo ==== %date% %time% ==== >> data\content-run.log
set "NODE=C:\Users\user\AppData\Local\Microsoft\WinGet\Packages\OpenJS.NodeJS.LTS_Microsoft.Winget.Source_8wekyb3d8bbwe\node-v24.16.0-win-x64\node.exe"
if not exist "%NODE%" set "NODE=node"
"%NODE%" --no-deprecation collector\content-periods.mjs >> data\content-run.log 2>&1
