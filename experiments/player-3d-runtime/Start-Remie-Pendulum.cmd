@echo off
setlocal
if not exist "%~dp0local\build-live-pendulum\RemieLive.exe" (
    echo Remie Live Pendulum is missing. See PENDULUM.md for build instructions.
    pause
    exit /b 1
)
start "" "%~dp0local\build-live-pendulum\RemieLive.exe" -wave4-live -force-d3d11 -screen-fullscreen 0 -screen-width 600 -screen-height 796
