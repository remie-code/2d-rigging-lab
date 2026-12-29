@echo off
setlocal
if "%~1"=="" exit /b 1
set "TEMP=%~1"
set "TMP=%~1"
call "%ProgramFiles(x86)%\Microsoft Visual Studio\2022\BuildTools\VC\Auxiliary\Build\vcvars64.bat" || exit /b 1
pushd "%~1" || exit /b 1
cl /nologo /std:c++20 /EHsc /W4 /WX /O2 /MD /c "%~dp0observation.cpp" "%~dp0trial_stream.cpp" "%~dp0contract_stream.cpp" "%~dp0contract_test.cpp" || exit /b 1
link /nologo observation.obj trial_stream.obj contract_stream.obj /out:contract-stream.exe || exit /b 1
link /nologo observation.obj trial_stream.obj contract_test.obj /out:contract-test.exe || exit /b 1
popd
