@echo off
setlocal
if "%~1"=="" exit /b 1
set "TEMP=%~1"
set "TMP=%~1"
call "%ProgramFiles(x86)%\Microsoft Visual Studio\2022\BuildTools\VC\Auxiliary\Build\vcvars64.bat" || exit /b 1
pushd "%~1" || exit /b 1
copy /Y "..\ort\runtimes\win-x64\native\*.dll" . >nul || exit /b 1
copy /Y "..\dml\bin\x64-win\DirectML.dll" . >nul || exit /b 1
cl /nologo /std:c++20 /EHsc /W4 /WX /O2 /MD /external:I..\ort\build\native\include /external:I..\dml\include /external:W0 /I"%~dp0." /c "%~dp0observation.cpp" "%~dp0track.cpp" "rtmw-timed.cpp" "%~dp0live.cpp" "%~dp0preview.cpp" "%~dp0trial_stream.cpp" "%~dp0replay.cpp" "%~dp0replay_fake.cpp" || exit /b 1
set "COMMON=observation.obj live.obj preview.obj trial_stream.obj replay.obj windowscodecs.lib crypt32.lib ole32.lib"
link /nologo %COMMON% track.obj rtmw-timed.obj ..\ort\runtimes\win-x64\native\onnxruntime.lib dxgi.lib bcrypt.lib /out:rtmw-replay.exe || exit /b 1
link /nologo %COMMON% replay_fake.obj /out:replay-test.exe || exit /b 1
dumpbin /dependents rtmw-replay.exe >replay-dependents.txt || exit /b 1
popd
