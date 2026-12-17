@echo off
chcp 65001 >nul
cd /d "%~dp0"
echo 「B팀 관리제품 자동화」 프로그램을 설치합니다.
where node >nul 2>nul
if errorlevel 1 (
  echo Node.js 가 없습니다. PowerShell 에서 winget install OpenJS.NodeJS.LTS 를 실행한 뒤 다시 실행하세요.
  echo.
  pause
  exit /b 1
)
if not exist "node_modules\playwright-core\package.json" (
  echo 필요한 패키지를 설치합니다...
  call npm install --no-fund --no-audit
)
powershell -NoProfile -ExecutionPolicy Bypass -File "tools\install-app.ps1"
if not errorlevel 1 wscript.exe //B //Nologo "tools\run-app-hidden.vbs"
echo.
pause
