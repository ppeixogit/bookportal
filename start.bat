@echo off
setlocal
cd /d "%~dp0"

set "NODE="
where node >nul 2>nul && set "NODE=node"
if not defined NODE (
    if exist "%USERPROFILE%\.dsh\dsh-runtimes\dsh-primary-runtime\dependencies\node\bin\node.exe" (
        set "NODE=%USERPROFILE%\.dsh\dsh-runtimes\dsh-primary-runtime\dependencies\node\bin\node.exe"
    )
)
if not defined NODE (
    echo.
    echo  [ERROR] Node.js was not found.
    echo  Install it from https://nodejs.org/ ^(LTS version^) and run start.bat again.
    echo.
    pause
    exit /b 1
)

if not exist "node_modules\express" (
    echo.
    echo  Dependencies not installed yet. Installing...
    echo.
    "%NODE%" "%USERPROFILE%\.dsh\dsh-runtimes\dsh-primary-runtime\dependencies\pnpm\bin\pnpm.mjs" install --store-dir "%~dp0.pnpm-store"
    if errorlevel 1 (
        echo.
        echo  [ERROR] Could not install dependencies. Check your internet connection.
        pause
        exit /b 1
    )
)

if not exist "node_modules\.flat-deps" (
    echo.
    echo  Preparing dependencies (first run only)...
    "%NODE%" scripts\flatten.mjs
    if errorlevel 1 (
        echo.
        echo  [ERROR] Could not prepare dependencies.
        pause
        exit /b 1
    )
)

echo.
echo   ==================================================
echo     Manga and Books Portal
echo     http://localhost:8721
echo     Keep this window open. Press Ctrl+C to stop.
echo   ==================================================
echo.
start "" "http://localhost:8721"
"%NODE%" server\index.js
pause
