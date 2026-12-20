@echo off
setlocal
pushd "%~dp0"
if not exist dist mkdir dist
for /f "usebackq tokens=*" %%i in (`"%ProgramFiles(x86)%\Microsoft Visual Studio\Installer\vswhere.exe" -latest -products * -requires Microsoft.VisualStudio.Component.VC.Tools.x86.x64 -property installationPath`) do set "VSROOT=%%i"
if not defined VSROOT (
  echo Visual Studio C++ x64 tools required. 1>&2
  exit /b 1
)
call "%VSROOT%\VC\Auxiliary\Build\vcvars64.bat" || exit /b 1
cl.exe /nologo /std:c++20 /EHsc /permissive- /W4 /O2 /MT /utf-8 /Fo:dist\wgc.obj /Fe:dist\soul-wgc.exe wgc.cpp /link windowsapp.lib d3d11.lib ole32.lib user32.lib windowscodecs.lib
set "rc=%ERRORLEVEL%"
popd
exit /b %rc%
