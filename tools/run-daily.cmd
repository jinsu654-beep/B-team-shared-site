@echo off
rem Daily TikTok Shop -> sheet update (Windows Task Scheduler: "B팀 매출 대시보드 수집", 15:00).
chcp 65001 >nul
cd /d "%~dp0.."
if not exist data mkdir data
echo ==== %date% %time% ==== >> data\sync-run.log
set "NODE=C:\Users\user\AppData\Local\Microsoft\WinGet\Packages\OpenJS.NodeJS.LTS_Microsoft.Winget.Source_8wekyb3d8bbwe\node-v24.16.0-win-x64\node.exe"
if not exist "%NODE%" set "NODE=node"
"%NODE%" --no-deprecation collector\daily.mjs >> data\sync-run.log 2>&1
