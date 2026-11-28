@echo off
title Instalador de Servicio AnyPC Enterprise (Pre-Login / Bloqueo)
echo ============================================================
echo   AnyPC Enterprise v3.6.0 - Instalador de Servicio Windows
echo ============================================================
echo.
echo Se instalara AnyPCService en C:\Program Files\AnyPC para que:
echo  - Inicie automaticamente al encender la PC (antes del login)
echo  - Puedas conectarte desde la pantalla de bloqueo de Windows
echo  - Conserve tu ID actual y contrasena maestra sin duplicados
echo.

cd /d "%~dp0"
AnyPCService.exe --install
if %ERRORLEVEL% NEQ 0 (
    echo.
    echo [AVISO] Si Kaspersky bloqueo la instalacion en Program Files,
    echo agrega C:\Program Files\AnyPC a exclusiones y vuelve a ejecutar este archivo.
    pause
    exit /b 1
)
echo.
echo [LISTO] Ya puedes abrir AnyPC.exe para ver tu codigo o conectarte desde otra PC/celular incluso antes de iniciar sesion.
pause
