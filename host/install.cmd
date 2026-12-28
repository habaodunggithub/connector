@echo off
rem Puts Connector on this computer, for this account only. Run it again to update.
where py >nul 2>nul
if errorlevel 1 (python "%~dp0manage.py" install) else (py -3 "%~dp0manage.py" install)
if "%1"=="" pause
