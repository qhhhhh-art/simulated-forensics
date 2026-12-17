@echo off
setlocal
set "runtime=%USERPROFILE%\.cache\codex-runtimes\codex-primary-runtime\dependencies\node\bin\node.exe"
if exist "%runtime%" goto launch
set "runtime=node.exe"
where node.exe >nul 2>&1
if not errorlevel 1 goto launch
echo For live routing install Node.js 20 or newer. Opening the standalone page.
if exist "%~dp0Mojian.html" (start "" "%~dp0Mojian.html") else (start "" "%~dp0outputs\Mojian.html")
exit /b
:launch
"%runtime%" "%~dp0start.cjs"
if errorlevel 1 pause
