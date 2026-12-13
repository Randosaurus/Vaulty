@echo off
rem Starts the Vaulty app locally and opens it in the browser.
rem Keep this window open while using the app. Closing it stops the app.
setlocal
cd /d "%~dp0"
title Vaulty

rem localhost (not 127.0.0.1): passkeys do not work on plain IP addresses
set "URL=http://localhost:8090/"
rem Turns on the development helpers in pb_hooks/devuser.pb.js (test login, mails as files)
set "TRESOR_DEV=1"

curl.exe -s -o nul --max-time 2 "%URL%api/health" && (
    echo Vaulty is already running.
    start "" "%URL%"
    exit /b 0
)

if not exist "%~dp0pocketbase.exe" (
    echo pocketbase.exe is missing in %~dp0
    pause
    exit /b 1
)

start "" /b powershell -NoProfile -WindowStyle Hidden -Command "Start-Sleep -Seconds 2; Start-Process '%URL%'"

echo.
echo   Vaulty is running at %URL%
echo   Keep this window open. Close it to stop Vaulty.
echo.
"%~dp0pocketbase.exe" serve --http=127.0.0.1:8090
pause
