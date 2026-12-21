@echo off
setlocal EnableDelayedExpansion
cd /d "%~dp0"
set "PM_ROOT=%CD%"
title TNet Photos Magician - Install
echo ============================================================
echo   Transformation Photos Magician v3.1 installer
echo   Desktop app with ALO. Everything downloads NOW, during
echo   setup, so the app works offline on first open:
echo   Electron + face engine + face models (38.9 MB).
echo ============================================================
echo.

rem --- Node.js -------------------------------------------------
where node >nul 2>nul
if errorlevel 1 (
  echo Node.js is not installed. Installing it now with winget...
  winget install -e --id OpenJS.NodeJS.LTS --accept-source-agreements --accept-package-agreements
  echo.
  echo If Node just installed, close this window and run install.bat again.
  pause
  exit /b 1
)
echo [OK] Node.js found:
node --version
echo.

rem --- Electron + onnxruntime (face engine) via npm ------------
echo Installing the app (Electron + face engine). This can take a few minutes...
call npm install
if not exist "node_modules\electron\dist\electron.exe" (
  echo Electron missing after npm install - installing it directly...
  call npm install electron@33
)
if not exist "node_modules\electron\dist\electron.exe" (
  echo [X] Electron failed to install. Check your internet connection
  echo     and run install.bat again.
  pause
  exit /b 1
)
echo [OK] Electron installed.
if not exist "node_modules\onnxruntime-node\package.json" (
  echo Face engine missing after npm install - installing it directly...
  call npm install onnxruntime-node@1.20
)
if exist "node_modules\onnxruntime-node\package.json" (
  echo [OK] Face engine ^(onnxruntime^) installed.
) else (
  echo [!] Face engine could not be installed. Sorting and Deep Scan
  echo     still work; Face Recognition will show a Repair message.
)
echo.

rem --- Face models: download during setup, verify size+SHA-256 -
rem OpenCV Zoo (github.com/opencv/opencv_zoo), exact sizes/checksums.
if not exist "app\models" mkdir "app\models"
set "MODEL_FAIL="
call :download_model "face_detection_yunet_2023mar.onnx" "https://github.com/opencv/opencv_zoo/raw/main/models/face_detection_yunet/face_detection_yunet_2023mar.onnx" "232589" "8f2383e4dd3cfbb4553ea8718107fc0423210dc964f9f4280604804ed2552fa4"
call :download_model "face_recognition_sface_2021dec.onnx" "https://github.com/opencv/opencv_zoo/raw/main/models/face_recognition_sface/face_recognition_sface_2021dec.onnx" "38696353" "0ba9fbfa01b5270c96627c4ef784da859931e02f04419c829e83484087c34e79"
if defined MODEL_FAIL (
  echo.
  echo [X] Face models did NOT download completely ^(see above^).
  echo     Sorting and Deep Scan work now. For Face Recognition:
  echo     check your internet and run install.bat again, or open
  echo     the app and use Settings - Repair face models.
) else (
  echo [OK] Face models installed and verified ^(38.9 MB, offline-ready^).
)
echo.

rem --- Desktop shortcut: real icon, NO command prompt ----------
echo Creating desktop shortcut "Photos Magician" ...
powershell -NoProfile -ExecutionPolicy Bypass -Command ^
  "$ws = New-Object -ComObject WScript.Shell;" ^
  "$lnk = $ws.CreateShortcut([IO.Path]::Combine([Environment]::GetFolderPath('Desktop'),'Photos Magician.lnk'));" ^
  "$lnk.TargetPath = Join-Path $env:PM_ROOT 'node_modules\electron\dist\electron.exe';" ^
  "$lnk.Arguments = '\"' + $env:PM_ROOT + '\"';" ^
  "$lnk.WorkingDirectory = $env:PM_ROOT;" ^
  "$lnk.IconLocation = Join-Path $env:PM_ROOT 'app\assets\alo.ico';" ^
  "$lnk.Description = 'TNet Photos Magician with ALO - sort your photos';" ^
  "$lnk.Save()"
if errorlevel 1 echo [!] Shortcut creation failed - you can still start with run-hidden.vbs

echo.
echo ============================================================
echo   DONE. Starting Photos Magician now (no command prompt)...
echo   - Double-click "Photos Magician" on your Desktop any time.
echo   - Step 1 choose folder, step 2 arrange, step 3 SORT.
echo   - Ask ALO in the chat panel on the right: try "help".
echo ============================================================
echo.
start "" "node_modules\electron\dist\electron.exe" "%PM_ROOT%"
pause
exit /b 0

rem ============================================================
rem :download_model  file  url  expected_bytes  expected_sha256
rem Skips if already present+verified. Progress bar, retry once,
rem size + SHA-256 verify. Sets MODEL_FAIL on failure.
rem ============================================================
:download_model
set "M_FILE=%~1"
set "M_URL=%~2"
set "M_BYTES=%~3"
set "M_SHA=%~4"
set "M_DEST=app\models\%M_FILE%"
call :verify_model
if not errorlevel 1 (
  echo [OK] %M_FILE% already installed and verified.
  exit /b 0
)
for /L %%A in (1,1,2) do (
  echo Downloading %M_FILE% ^(%M_BYTES% bytes, attempt %%A of 2^)...
  where curl.exe >nul 2>nul
  if not errorlevel 1 (
    curl.exe -L --retry 1 --progress-bar -o "%M_DEST%.part" "%M_URL%"
  ) else (
    powershell -NoProfile -ExecutionPolicy Bypass -Command "$ProgressPreference='Continue'; Invoke-WebRequest -Uri $env:M_URL -OutFile ($env:M_DEST + '.part')"
  )
  if exist "%M_DEST%.part" move /Y "%M_DEST%.part" "%M_DEST%" >nul
  call :verify_model
  if not errorlevel 1 (
    echo [OK] %M_FILE% downloaded and verified.
    exit /b 0
  )
  echo [!] %M_FILE% failed verification ^(incomplete or corrupt^).
  if exist "%M_DEST%" del "%M_DEST%"
)
echo [X] Could not download %M_FILE% after 2 attempts.
set "MODEL_FAIL=1"
exit /b 0

rem :verify_model - exit 0 only if size AND sha256 match
:verify_model
if not exist "%M_DEST%" exit /b 1
for %%F in ("%M_DEST%") do set "M_SIZE=%%~zF"
if not "%M_SIZE%"=="%M_BYTES%" exit /b 1
set "M_HASH="
for /f "usebackq delims=" %%H in (`powershell -NoProfile -Command "(Get-FileHash -Algorithm SHA256 -LiteralPath (Join-Path $env:PM_ROOT $env:M_DEST)).Hash.ToLower()"`) do set "M_HASH=%%H"
if /I "%M_HASH%"=="%M_SHA%" exit /b 0
exit /b 1
