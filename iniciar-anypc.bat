@echo off
title AnyPC Enterprise - Servidor y Acceso Remoto
cd /d "%~dp0"
echo ========================================================
echo        Iniciando AnyPC Enterprise Remote Desktop
echo ========================================================
echo.
start "AnyPC Server" node server.js
timeout /t 2 /nobreak >nul

if exist "cloudflared.exe" (
    echo Iniciando Tunel Seguro de Cloudflare...
    cloudflared.exe tunnel --url http://localhost:5050
) else (
    echo.
    echo Servidor AnyPC activo en red local (Wi-Fi / Ethernet).
    echo Abriendo aplicativo AnyPC...
    if exist "AnyPC.exe" (
        start AnyPC.exe
    ) else (
        start http://localhost:5050
    )
)
pause
