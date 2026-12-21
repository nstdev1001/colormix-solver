@echo off
chcp 65001 >nul
cd /d "%~dp0"
where node >nul 2>nul
if errorlevel 1 (
  echo [!] Chua co Node.js. Hay cai Node.js 18+ tai https://nodejs.org roi chay lai setup.bat
  pause
  exit /b 1
)
echo == Cai thu vien...
call npm install || goto :err
echo == Tai trinh duyet Chromium cho Playwright...
call npx playwright install chromium || goto :err
echo.
echo Xong! Chay run.bat de bat dau.
pause
exit /b 0
:err
echo [!] Cai dat that bai.
pause
exit /b 1
