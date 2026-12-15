@echo off
cd /d "%~dp0"
"C:\Program Files\Git\bin\bash.exe" scripts/ralph.sh -n 3 --publier %*
pause
