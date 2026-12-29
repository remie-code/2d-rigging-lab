@echo off
setlocal
if "%~1"=="" exit /b 1
set "TEMP=%~1"
set "TMP=%~1"
call "%ProgramFiles(x86)%\Microsoft Visual Studio\2022\BuildTools\VC\Auxiliary\Build\vcvars64.bat" || exit /b 1
pushd "%~1" || exit /b 1
copy /Y "..\ort\runtimes\win-x64\native\*.dll" . >nul || exit /b 1
copy /Y "..\dml\bin\x64-win\DirectML.dll" . >nul || exit /b 1
cl /nologo /std:c++20 /EHsc /W4 /WX /O2 /MD /external:I..\ort\build\native\include /external:I..\dml\include /external:W0 /c "%~dp0observation.cpp" "%~dp0trial_stream.cpp" "%~dp0trial.cpp" "%~dp0track.cpp" "%~dp0rtmw.cpp" || exit /b 1
link /nologo observation.obj trial_stream.obj trial.obj track.obj rtmw.obj ..\ort\runtimes\win-x64\native\onnxruntime.lib dxgi.lib bcrypt.lib /out:rtmw-trial.exe || exit /b 1
popd
