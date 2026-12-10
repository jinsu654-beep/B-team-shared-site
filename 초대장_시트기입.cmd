@echo off
chcp 65001 >nul
cd /d "%~dp0"
echo TikTok target invitations -^> Google Sheet
echo   keyword 1DCC = 다크아 1종, 3DCC = 다크아 3종
set /p KEYWORD=Keyword (e.g. 3DCC): 
set /p SHEET=Sheet ID (between /d/ and /edit): 
set /p GID=Tab gid (number after gid=): 
set "NODE=C:\Users\user\AppData\Local\Microsoft\WinGet\Packages\OpenJS.NodeJS.LTS_Microsoft.Winget.Source_8wekyb3d8bbwe\node-v24.16.0-win-x64\node.exe"
if not exist "%NODE%" set "NODE=node"
"%NODE%" --no-deprecation collector\invitations.mjs --keyword "%KEYWORD%" --sheet "%SHEET%" --gid "%GID%"
echo.
pause
