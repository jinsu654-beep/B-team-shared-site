@echo off
chcp 65001 >nul
cd /d "%~dp0"
echo Google Sheets sign-in (Chrome)
set "NODE=C:\Users\user\AppData\Local\Microsoft\WinGet\Packages\OpenJS.NodeJS.LTS_Microsoft.Winget.Source_8wekyb3d8bbwe\node-v24.16.0-win-x64\node.exe"
if not exist "%NODE%" set "NODE=node"
"%NODE%" --no-deprecation collector\login-google.mjs
echo.
pause
