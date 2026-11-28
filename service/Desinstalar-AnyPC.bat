@echo off
title Desinstalador de AnyPC Enterprise v3.6.0
echo ============================================================
echo   Desinstalador Limpio de AnyPC Enterprise (Todas las Versiones)
echo ============================================================
echo.
echo Elige una opcion:
echo   [1] Desinstalar conservando mi ID y contrasena guardada (Recomendado)
echo   [2] Desinstalar y borrar tambien mi ID y configuracion
echo.
set /p OPC="Opcion (1 o 2): "
cd /d "%~dp0"
if "%OPC%"=="2" (
    AnyPCService.exe --uninstall --purge-config
) else (
    AnyPCService.exe --uninstall
)
pause
