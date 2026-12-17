@echo off
rem The program window "B team automation" (collector\app.mjs), started by tools\run-app-hidden.vbs.
chcp 65001 >nul
cd /d "%~dp0.."
if not exist data mkdir data
set "NODE=C:\Users\user\AppData\Local\Microsoft\WinGet\Packages\OpenJS.NodeJS.LTS_Microsoft.Winget.Source_8wekyb3d8bbwe\node-v24.16.0-win-x64\node.exe"
if not exist "%NODE%" set "NODE=node"
"%NODE%" --no-deprecation collector\app.mjs >> data\app.log 2>&1
