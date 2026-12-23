@echo off
setlocal
set "app=%LOCALAPPDATA%\Codex Usage Dashboard\codex-usage-dashboard.exe"
if exist "%app%" (
  start "" "%app%"
  exit /b 0
)
echo Codex Usage Dashboard is not installed. Please install the Windows app first.
pause
exit /b 1
