@echo off
title Compilador Nativo de Agente AnyPC
echo ========================================================
echo   Compilando Agente Nativo con el Compilador de Windows
echo ========================================================
echo.
C:\Windows\Microsoft.NET\Framework64\v4.0.30319\csc.exe /target:exe /optimize+ /platform:anycpu /out:"..\NovaDeskAgent.exe" NovaDeskAgent.cs
if %ERRORLEVEL% EQU 0 (
    echo.
    echo [EXITO] Agente compilado limpiamente y verificado por Windows.
) else (
    echo.
    echo [ERROR] Error durante la compilacion.
)
pause