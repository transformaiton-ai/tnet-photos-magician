@echo off
setlocal
title TNet Photos Magician - Install
echo === Transformation Photos Magician v3 (desktop app) ===
where node >nul 2>nul
if errorlevel 1 (
  echo Node.js is not installed. Installing it now with winget...
  winget install -e --id OpenJS.NodeJS.LTS --accept-source-agreements --accept-package-agreements
  echo.
  echo If Node just installed, close this window and run install.bat again.
  pause
  exit /b
)
echo Installing the app (Electron + face engine). This can take a few minutes...
call npm install --omit=dev
if errorlevel 1 ( echo Install failed. Check your internet and run install.bat again. & pause & exit /b )
call npm install --save-dev electron@^33
echo Creating desktop shortcut...
powershell -NoProfile -Command "$s=(New-Object -ComObject WScript.Shell).CreateShortcut([Environment]::GetFolderPath('Desktop')+'\Photos Magician.lnk'); $s.TargetPath='%CD%\start.bat'; $s.WorkingDirectory='%CD%'; $s.Save()"
echo.
echo Done! Double-click "Photos Magician" on your Desktop, or run start.bat here.
pause
