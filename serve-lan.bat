@echo off
rem AESA-SIM LAN server - port 8080
cd /d "%~dp0"
echo Serving %cd%\dist on http://0.0.0.0:8080
python -m http.server 8080 --bind 0.0.0.0 --directory "%cd%\dist"
pause
