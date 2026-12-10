@echo off
rem New products from the dashboard admin page (Windows Task Scheduler, every 2 minutes).
chcp 65001 >nul
cd /d "%~dp0.."
if not exist data mkdir data
set "NODE=C:\Users\user\AppData\Local\Microsoft\WinGet\Packages\OpenJS.NodeJS.LTS_Microsoft.Winget.Source_8wekyb3d8bbwe\node-v24.16.0-win-x64\node.exe"
if not exist "%NODE%" set "NODE=node"
"%NODE%" --no-deprecation collector\requests.mjs >> data\requests.log 2>&1
