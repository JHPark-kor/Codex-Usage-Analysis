@echo off
setlocal
python -B -X utf8 "%~dp0codes\web.py"
if errorlevel 1 pause
