@echo off
rem Puts Connector on this computer, for this account only. Run it again to update.
rem Connector has a Python of its own, so that no other program can change or remove it.
setlocal
set "home=%LOCALAPPDATA%\Connector"
set "python=%home%\python\python.exe"
if exist "%python%" goto install

set "kind=amd64"
set "sum=52b9775fe08eb7344068fb2ea161482cd78fdccbbe921603271cd60aaaec5964"
if /i not "%PROCESSOR_ARCHITECTURE%"=="ARM64" goto get
set "kind=arm64"
set "sum=e3468b4af2bec7dd6390a271f347213b1a18658b0bf33a9d2b73554a2fba536e"

:get
set "name=python-3.14.11-embed-%kind%.zip"
set "package=%~dp0%name%"
if not exist "%home%" mkdir "%home%"
rem Programs of Windows cannot read every path, for example one with Vietnamese letters, so they get only names.
pushd "%home%"
if exist python.zip del python.zip
if exist "%package%" copy /y "%package%" python.zip >nul
if exist python.zip goto check
echo Getting Python 3.14, which Connector is written in.
"%SystemRoot%\System32\curl.exe" -fL --progress-bar --retry 3 --connect-timeout 20 -o python.zip "https://www.python.org/ftp/python/3.14.11/%name%"
if errorlevel 1 goto offline

:check
"%SystemRoot%\System32\certutil.exe" -hashfile python.zip SHA256 | "%SystemRoot%\System32\findstr.exe" /i /x "%sum%" >nul
if errorlevel 1 goto broken
if exist python.new rmdir /s /q python.new
mkdir python.new
"%SystemRoot%\System32\tar.exe" -xf python.zip -C python.new
if errorlevel 1 goto broken
if exist python rmdir /s /q python
move python.new python >nul
if errorlevel 1 goto broken
del python.zip
popd

:install
"%python%" -I "%~dp0manage.py" install
goto end

:offline
echo Python could not be downloaded. Check the network, then run install.cmd again.
goto end

:broken
echo Python did not arrive as it was published. Run install.cmd again.
if exist python.zip del python.zip

:end
if "%~1"=="" pause
