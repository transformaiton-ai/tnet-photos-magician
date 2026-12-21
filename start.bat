@echo off
rem Start Photos Magician with NO command prompt left open:
rem electron.exe is a GUI app; "start" detaches and this window closes.
cd /d "%~dp0"
if not exist "node_modules\electron\dist\electron.exe" (
  echo Photos Magician is not installed yet.
  echo Double-click install.bat first.
  pause
  exit /b 1
)
start "" "node_modules\electron\dist\electron.exe" "%CD%"
