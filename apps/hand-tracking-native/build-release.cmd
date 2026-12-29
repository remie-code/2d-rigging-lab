@echo off
setlocal
if "%~1"=="" exit /b 1
pushd "%~1" || exit /b 1
set "TEMP=%CD%"
set "TMP=%CD%"
set "VSWHERE=%ProgramFiles(x86)%\Microsoft Visual Studio\Installer\vswhere.exe"
if not exist "%VSWHERE%" exit /b 1
"%VSWHERE%" -latest -products * -requires Microsoft.VisualStudio.Component.VC.Tools.x86.x64 -property installationPath >vs-location.txt || exit /b 1
set "VSROOT="
set /p VSROOT=<vs-location.txt
if not defined VSROOT exit /b 1
call "%VSROOT%\VC\Auxiliary\Build\vcvars64.bat" || exit /b 1
cl /nologo /std:c++20 /EHsc /W4 /WX /O2 /MD /external:Iort\build\native\include /external:Idml\include /external:W0 /c "%~dp0observation.cpp" "%~dp0track.cpp" "%~dp0rtmw.cpp" "%~dp0live.cpp" "%~dp0preview.cpp" "%~dp0camera.cpp" || exit /b 1
link /nologo /machine:x64 /out:rtmw-camera.exe observation.obj track.obj rtmw.obj live.obj preview.obj camera.obj ort\runtimes\win-x64\native\onnxruntime.lib dxgi.lib bcrypt.lib mf.lib mfplat.lib mfreadwrite.lib mfuuid.lib ole32.lib windowscodecs.lib crypt32.lib || exit /b 1
dumpbin /dependents rtmw-camera.exe ort\runtimes\win-x64\native\onnxruntime.dll ort\runtimes\win-x64\native\onnxruntime_providers_shared.dll dml\bin\x64-win\DirectML.dll >dependents.txt || exit /b 1
popd
