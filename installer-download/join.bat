@echo off
cd /d "%~dp0"
copy /b Lumora-Studio-Setup-2.0.0.exe.part0 + Lumora-Studio-Setup-2.0.0.exe.part1 Lumora-Studio-Setup-2.0.0.exe
echo.
echo Done. Double-click Lumora-Studio-Setup-2.0.0.exe to install.
pause
