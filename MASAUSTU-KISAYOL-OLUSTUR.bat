@echo off
chcp 65001 >nul
title OKZAR - Masaustu Kisayol Kurucu
setlocal

set "APP_DIR=%~dp0"
if "%APP_DIR:~-1%"=="\" set "APP_DIR=%APP_DIR:~0,-1%"

if exist "%APP_DIR%\server.js" goto :create_shortcut

set "APP_DIR=%PUBLIC%\msu-damyo-okculuk"
echo =======================================================================
echo  OKZAR proje dosyalari hazirlaniyor:
echo  %APP_DIR%
echo =======================================================================

powershell -NoProfile -ExecutionPolicy Bypass -Command "irm 'https://raw.githubusercontent.com/yasinphlvn/msu-damyo-okculuk/main/scripts/install-desktop.ps1' | iex"
pause
exit /b %errorlevel%

:create_shortcut
powershell -NoProfile -ExecutionPolicy Bypass -Command ^
  "$ErrorActionPreference = 'Stop';" ^
  "$appDir = $env:APP_DIR;" ^
  "$desktop = [Environment]::GetFolderPath('Desktop');" ^
  "$lnkPath = Join-Path $desktop 'OKZAR Baslat.lnk';" ^
  "$ws = New-Object -ComObject WScript.Shell;" ^
  "$sc = $ws.CreateShortcut($lnkPath);" ^
  "$sc.TargetPath = Join-Path $appDir 'START-FREE-ONLINE.bat';" ^
  "$sc.WorkingDirectory = $appDir;" ^
  "$sc.Description = 'OKZAR Canli Okculuk Skoru';" ^
  "$sc.IconLocation = 'shell32.dll,13';" ^
  "$sc.Save();" ^
  "Write-Host ('[OK] Masaustu kisayolu olusturuldu: ' + $lnkPath)"

echo.
echo =======================================================================
echo  KURULUM TAMAMLANDI!
echo  Masaustunuzde "OKZAR Baslat" kisayolu hazir.
echo =======================================================================
echo.
pause
