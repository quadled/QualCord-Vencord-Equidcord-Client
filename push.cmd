@echo off
cd /d "%~dp0"
echo ========================================================
echo [ZenCord] Pushe Repository zu GitHub...
echo Ziel: https://github.com/quadled/ZenCord
echo ========================================================
git push -u origin main
echo.
echo Fertig!
pause
