@echo off
title Instalador de Servicio AnyPC Enterprise v4.2.0 (Pre-Login / Bloqueo)
echo ============================================================
echo   AnyPC Enterprise v4.2.0 - Instalador de Servicio Windows
echo ============================================================
echo.
echo Se instalara AnyPCService en C:\Program Files\AnyPC para que:
echo  - Inicie automaticamente al encender la PC (antes del login)
echo  - Puedas conectarte desde la pantalla de bloqueo de Windows
echo  - Conserve tu ID actual, clave maestra y Relay 443
echo.

pushd "%~dp0" >nul 2>&1

if not exist "%~dp0AnyPCService.exe" (
    echo [ERROR] No se encontro AnyPCService.exe junto a este instalador.
    echo.
    echo Causas mas comunes:
    echo  1. Abriste este .bat directamente DENTRO del archivo .ZIP sin descomprimirlo.
    echo     Solucion: Haz clic derecho en AnyPC-Servicio-Windows.zip ^> "Extraer todo..."
    echo     y ejecuta Instalar-Servicio-AnyPC.bat desde la carpeta extraida.
    echo  2. Kaspersky o Windows Defender puso en cuarentena a AnyPCService.exe.
    echo     Solucion: Agrega exclusiones para esta carpeta y C:\Program Files\AnyPC.
    echo.
    popd >nul 2>&1
    pause
    exit /b 1
)

if not exist "%~dp0AnyPCDesktopWorker.exe" (
    echo [ERROR] Falta AnyPCDesktopWorker.exe en esta carpeta. Extrae TODOS los archivos del ZIP.
    popd >nul 2>&1
    pause
    exit /b 1
)

"%~dp0AnyPCService.exe" --install
set EXITCODE=%ERRORLEVEL%
popd >nul 2>&1

if %EXITCODE% NEQ 0 (
    echo.
    echo [AVISO] Si Kaspersky bloqueo la instalacion en Program Files,
    echo agrega C:\Program Files\AnyPC a exclusiones y vuelve a ejecutar este archivo como Administrador.
    pause
    exit /b %EXITCODE%
)
echo.
echo [LISTO] Servicio Pre-Login v4.2.0 instalado correctamente.
echo Ya puedes abrir AnyPC.exe para ver tu codigo o conectarte incluso desde la pantalla de bloqueo.
pause
