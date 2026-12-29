@echo off
title Desinstalador de Servicio AnyPC Enterprise v4.2.0
echo ============================================================
echo   AnyPC Enterprise v4.2.0 - Desinstalador de Servicio
echo ============================================================
echo.
pushd "%~dp0" >nul 2>&1
if exist "C:\Program Files\AnyPC\AnyPCService.exe" (
    "C:\Program Files\AnyPC\AnyPCService.exe" --uninstall
) else if exist "%~dp0AnyPCService.exe" (
    "%~dp0AnyPCService.exe" --uninstall
) else (
    sc stop AnyPCService >nul 2>&1
    sc delete AnyPCService >nul 2>&1
)
popd >nul 2>&1
echo.
echo [LISTO] Servicio AnyPC detenido y desinstalado.
pause
