@echo off
chcp 65001 >nul
cd /d "%~dp0"
if not exist node_modules\playwright (
  echo Chua cai dat - dang chay setup.bat...
  call setup.bat || exit /b 1
)
if "%~1"=="" (
  set /p HEX=Nhap ma mau HEX ^(vd E8456B, bo trong = giai de dang hien^): 
) else (
  set "HEX=%~1"
)
node index.js %HEX% %2 %3 %4
echo.
pause
