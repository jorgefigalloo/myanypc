@echo off
title AnyPC - Servidor y Tunel Cloudflare
cd /d "%~dp0"
echo ========================================================
echo        Iniciando AnyPC Enterprise + Cloudflare Tunnel
echo ========================================================
echo.
start "AnyPC Server" node server.js
timeout /t 2 /nobreak >nul
echo.
echo Iniciando Tunel Seguro de Cloudflare...
cloudflared.exe tunnel --url http://localhost:5050
pause
