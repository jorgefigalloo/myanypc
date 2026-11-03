@echo off
title AnyPC Enterprise - Servidor y Acceso Remoto
cd /d "%~dp0"
echo ========================================================
echo        Iniciando AnyPC Enterprise Remote Desktop
echo ========================================================
echo.
if exist "AnyPC.exe" (
    echo Abriendo aplicativo AnyPC Enterprise (Anfitrion + Cliente)...
    start "" "AnyPC.exe"
) else (
    echo Iniciando servidor y tunel AnyPC...
    start "AnyPC Server" node server.js
    timeout /t 2 /nobreak >nul
    start http://localhost:5050
)
