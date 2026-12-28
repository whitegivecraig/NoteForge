@echo off
cd /d "%~dp0\.."
python scripts\local-webdav-server.py
pause
