@echo off
setlocal
if "%~1"=="" exit /b 1
pushd "%~1" || exit /b 1
set "TEMP=%CD%"
set "TMP=%CD%"
set "VSROOT="
set /p VSROOT=<vs-location.txt
if not defined VSROOT exit /b 1
call "%VSROOT%\VC\Auxiliary\Build\vcvars64.bat" || exit /b 1
cl /nologo /std:c++20 /EHsc /W4 /WX /O2 /MD /c "%~dp0trial.cpp" "%~dp0trial_stream.cpp" || exit /b 1
link /nologo /machine:x64 /out:smoke\trial.exe observation.obj track.obj rtmw.obj trial.obj trial_stream.obj ort\runtimes\win-x64\native\onnxruntime.lib dxgi.lib bcrypt.lib || exit /b 1
popd
