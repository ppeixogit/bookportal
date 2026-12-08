@echo off
setlocal
cd /d "%~dp0"

where gcloud >nul 2>nul
if errorlevel 1 (
    echo.
    echo  [ERROR] gcloud CLI not found.
    echo  Install it from https://cloud.google.com/sdk/docs/install
    echo.
    pause
    exit /b 1
)

set PROJECT=my-book-portal-21ebb
set REGION=us-central1
set BUCKET=my-book-portal-data

echo.
echo  ==================================================
echo   Manga and Books Portal - deploy to Cloud Run
echo   Deploying from: %CD%
echo   Project: %PROJECT%   Region: %REGION%
echo  ==================================================
echo.

echo  [1/3] Selecting the project...
gcloud config set project %PROJECT%
if errorlevel 1 ( echo FAILED & pause & exit /b 1 )

echo.
echo  [2/3] Creating the storage bucket %BUCKET% (an "already exists" error is fine)...
gcloud storage buckets create gs://%BUCKET% --location=%REGION%
if errorlevel 1 ( echo (bucket may already exist - continuing) )

echo.
echo  [3/3] Building and deploying (the first build takes a few minutes)...
gcloud run deploy my-book-portal --source . --region %REGION% --port 8080 --allow-unauthenticated --execution-environment gen2 --set-env-vars DATA_DIR=/data --add-volume name=mpdata,type=cloud-storage,bucket=%BUCKET% --add-volume-mount volume=mpdata,mount-path=/data

echo.
echo  Done! The portal URL is printed above (https://...run.app).
pause
