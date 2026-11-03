@echo off
title Compilador de Aplicativo AnyPC Desktop Standalone
echo ========================================================
echo   Compilando AnyPC.exe Standalone (C# + Recursos Web)
echo ========================================================
echo.
C:\Windows\Microsoft.NET\Framework64\v4.0.30319\csc.exe /target:winexe /win32icon:"..\app.ico" /r:System.Drawing.dll /r:System.Windows.Forms.dll /r:System.Web.Extensions.dll /r:System.IO.Compression.dll /r:System.IO.Compression.FileSystem.dll /resource:"..\public\index.html",index.html /resource:"..\public\style.css",style.css /resource:"..\public\app.js",app.js /resource:"..\public\favicon.ico",favicon.ico /out:"..\AnyPC.exe" AnyPCApp.cs
if %ERRORLEVEL% EQU 0 (
    echo.
    echo [EXITO] Aplicativo AnyPC.exe compilado con icono corporativo y servidor integrado.
) else (
    echo.
    echo [ERROR] Error al compilar AnyPC.exe.
)
