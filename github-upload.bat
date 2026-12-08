@echo off
setlocal
cd /d "%~dp0"

where git >nul 2>nul
if errorlevel 1 (
    echo.
    echo  [ERROR] Git is not installed.
    echo  Install it from https://git-scm.com/download/win ^(default options^)
    echo  and run this script again.
    echo.
    pause
    exit /b 1
)

echo.
echo  ==================================================
echo   Upload Manga & Books portal to GitHub
echo   Repository: ppeixogit/bookportal
echo  ==================================================
echo.

rem repo-local identity (only if none configured globally)
git config --global user.name  >nul 2>nul || git config --global user.name "ppeixogit"
git config --global user.email >nul 2>nul || git config --global user.email "pmla.peixoto@gmail.com"

if not exist ".git" (
    git init -b main
    echo  Initialized a new git repository.
)

git add -A
git commit -m "Manga & Books portal: full source (frontend + Node backend + deploy configs)"
if errorlevel 1 (
    echo  (nothing new to commit - continuing)
)

echo.
echo  Creating the repository and pushing...
echo  A browser window may open to sign in to GitHub ^(or enter your credentials^).
echo.

where gh >nul 2>nul
if not errorlevel 1 (
    gh auth status >nul 2>nul
    if not errorlevel 1 (
        gh repo create bookportal --public --source=. --remote=origin --push
        goto done
    )
)

git remote remove origin >nul 2>nul
git remote add origin https://github.com/ppeixogit/bookportal.git
git push -u origin main

:done
echo.
echo  Done! Check: https://github.com/ppeixogit/bookportal
pause
