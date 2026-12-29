@echo off
title Compilador de Servicio Windows AnyPC v4.3.0
echo ========================================================
echo   Compilando AnyPCService.exe y AnyPCDesktopWorker.exe
echo ========================================================
echo.

C:\Windows\Microsoft.NET\Framework64\v4.0.30319\csc.exe /nologo /codepage:65001 /target:exe /r:System.ServiceProcess.dll /out:"AnyPCService.exe" AnyPCService.cs
if %ERRORLEVEL% NEQ 0 (
    echo [ERROR] Fallo al compilar AnyPCService.exe
    exit /b 1
)

C:\Windows\Microsoft.NET\Framework64\v4.0.30319\csc.exe /nologo /codepage:65001 /target:winexe /win32icon:"..\app.ico" /r:System.Core.dll /r:System.Drawing.dll /r:System.Windows.Forms.dll /r:System.Web.Extensions.dll /resource:"..\public\index.html",index.html /resource:"..\public\style.css",style.css /resource:"..\public\app.js",app.js /resource:"..\public\favicon.ico",favicon.ico /resource:"..\public\js\e2ee-client.js",e2ee-client.js /resource:"..\public\js\password-vault.js",password-vault.js /resource:"..\public\js\mobile-touch.js",mobile-touch.js /resource:"..\public\js\remote-tools.js",remote-tools.js /resource:"..\public\manifest.json",manifest.json /resource:"..\public\sw.js",sw.js /out:"AnyPCDesktopWorker.exe" AnyPCDesktopWorker.cs modules\ServiceDesktopInput.cs ..\launcher\modules\NativeSecurity.cs ..\launcher\modules\NativeRelayClient.cs ..\launcher\modules\NativeFileManager.cs ..\launcher\modules\NativeTerminal.cs ..\launcher\modules\NativePrivacy.cs ..\launcher\modules\NativeUpdater.cs ..\launcher\modules\NativeClipboard.cs ..\launcher\modules\NativeDiscovery.cs ..\launcher\modules\NativeHttpServer.cs ..\launcher\modules\NativeWsServer.cs ..\launcher\modules\NativeInstaller.cs
if %ERRORLEVEL% NEQ 0 (
    echo [ERROR] Fallo al compilar AnyPCDesktopWorker.exe
    exit /b 1
)

echo.
echo [EXITO] Servicio Pre-Login AnyPC v4.3.0 compilado correctamente.
