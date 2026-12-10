@echo off
chcp 65001 >nul
cd /d "%~dp0"
echo TikTok All videos -^> Google Sheet (last 7 days, sorted by GMV)
echo   rows: VIEW 2000+ and items sold 5+  /  existing video rows are replaced
set /p PRODUCT=Product ID: 
set /p SHEET=Sheet ID (between /d/ and /edit): 
set /p GID=Tab gid (number after gid=): 
set "NODE=C:\Users\user\AppData\Local\Microsoft\WinGet\Packages\OpenJS.NodeJS.LTS_Microsoft.Winget.Source_8wekyb3d8bbwe\node-v24.16.0-win-x64\node.exe"
if not exist "%NODE%" set "NODE=node"
"%NODE%" --no-deprecation collector\videos.mjs --product "%PRODUCT%" --sheet "%SHEET%" --gid "%GID%" --replace
echo.
pause