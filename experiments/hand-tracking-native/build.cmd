@echo off
setlocal
set "A=C:\workspace\remie\private\hand-tracking\product\A"
set "TEMP=%A%"
set "TMP=%A%"
call "%ProgramFiles(x86)%\Microsoft Visual Studio\2022\BuildTools\VC\Auxiliary\Build\vcvars64.bat" || exit /b 1
pushd "%A%" || exit /b 1
copy /Y "ort\runtimes\win-x64\native\*.dll" . >nul || exit /b 1
copy /Y "dml\bin\x64-win\DirectML.dll" . >nul || exit /b 1
cl /nologo /std:c++20 /EHsc /W4 /O2 /MD /external:Iort\build\native\include /external:Idml\include /external:W0 "%~dp0probe.cpp" ort\runtimes\win-x64\native\onnxruntime.lib /Fe:probe.exe || exit /b 1
dumpbin /dependents probe.exe onnxruntime.dll DirectML.dll >dependents.txt
popd
