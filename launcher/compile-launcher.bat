@echo off
title Compilador de Aplicativo AnyPC Desktop Standalone v4.1.0
echo ========================================================
echo   Compilando AnyPC.exe Standalone v4.1.0 (C# Modular)
echo ========================================================
echo.
C:\Windows\Microsoft.NET\Framework64\v4.0.30319\csc.exe /nologo /codepage:65001 /target:winexe /win32icon:"..\app.ico" /win32manifest:"app.manifest" /r:System.Core.dll /r:System.Drawing.dll /r:System.Windows.Forms.dll /r:System.Web.Extensions.dll /resource:"..\public\index.html",index.html /resource:"..\public\style.css",style.css /resource:"..\public\app.js",app.js /resource:"..\public\favicon.ico",favicon.ico /resource:"..\public\js\e2ee-client.js",e2ee-client.js /resource:"..\public\js\password-vault.js",password-vault.js /resource:"..\public\js\mobile-touch.js",mobile-touch.js /resource:"..\public\js\remote-tools.js",remote-tools.js /resource:"..\public\manifest.json",manifest.json /resource:"..\public\sw.js",sw.js /out:"..\AnyPC.exe" AnyPCApp.cs modules\NativeSecurity.cs modules\NativeRelayClient.cs modules\NativeFileManager.cs modules\NativeTerminal.cs modules\NativePrivacy.cs modules\NativeInput.cs modules\NativeClipboard.cs modules\NativeDiscovery.cs modules\NativeHttpServer.cs modules\NativeWsServer.cs modules\NativeInstaller.cs
if %ERRORLEVEL% EQU 0 (
    echo.
    echo [EXITO] Aplicativo AnyPC.exe v4.1.0 compilado con UI estilo RustDesk, Archivos, Terminal y Privacidad.
) else (
    echo.
    echo [ERROR] Error al compilar AnyPC.exe.
    exit /b 1
)
