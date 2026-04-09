@echo off
title VoiceSheet AI - Launcher
echo.
echo  ========================================
echo   VoiceSheet AI - Starting...
echo  ========================================
echo.

cd /d "%~dp0"

:: Install dependencies if needed
pip install -r requirements.txt >nul 2>&1

:: Open Chrome after a short delay
start "" cmd /c "timeout /t 2 >nul && start chrome http://localhost:8000"

:: Start the server (this blocks until you close)
echo  Server running at http://localhost:8000
echo  Press Ctrl+C to stop.
echo.
python -m uvicorn server:app --host 0.0.0.0 --port 8000
pause
