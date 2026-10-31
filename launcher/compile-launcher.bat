@echo off
title Compilador de Aplicativo AnyPC Desktop
echo ========================================================
echo   Compilando AnyPC.exe con Icono y Ventana Nativa
echo ========================================================
echo.
C:\Windows\Microsoft.NET\Framework64\v4.0.30319\csc.exe /target:winexe /win32icon:"..\app.ico" /out:"..\AnyPC.exe" AnyPCApp.cs
if %ERRORLEVEL% EQU 0 (
    echo.
    echo [EXITO] Aplicativo AnyPC.exe compilado con icono corporativo.
) else (
    echo.
    echo [ERROR] Error al compilar AnyPC.exe.
)
pause