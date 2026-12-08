@echo off
setlocal
cd /d "%~dp0"

where cloudflared >nul 2>nul
if errorlevel 1 (
    echo.
    echo  [ERROR] cloudflared was not found.
    echo  Install it with:  winget install cloudflare.cloudflared
    echo.
    pause
    exit /b 1
)

echo.
echo   ==================================================
echo     Cloudflare tunnel for the Manga and Books Portal
echo     Make sure start.bat is running first ^(port 8721^).
echo     A public https URL will appear below - open it
echo     on any device. Press Ctrl+C to stop the tunnel.
echo   ==================================================
echo.
cloudflared tunnel --url http://localhost:8721
pause
