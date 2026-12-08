@echo off
setlocal
cd /d "%~dp0.."

echo ============================================
echo   Guangzhou Admission Simulation
echo ============================================
echo.

where powershell >nul 2>nul
if errorlevel 1 (
    echo [ERROR] PowerShell not found.
    pause
    exit /b 1
)

powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0start.ps1"
if errorlevel 1 (
    echo.
    echo Start failed. Check Java, Maven and MySQL.
    pause
    exit /b 1
)
