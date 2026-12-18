@echo off
setlocal
set "build=build-live-hair"
if /i "%~1"=="original" set "build=build-live"
if not exist "%~dp0local\%build%\RemieLive.exe" (
    echo Remie Live is missing. See LIVE.md for build instructions.
    pause
    exit /b 1
)
start "" "%~dp0local\%build%\RemieLive.exe" -wave4-live -force-d3d11 -screen-fullscreen 0 -screen-width 600 -screen-height 796
