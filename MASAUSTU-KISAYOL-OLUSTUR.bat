@echo off
chcp 65001 >nul
title MSU DAMYO Okculuk - Masaustu Kisayol Kurucu
setlocal

set "APP_DIR=%~dp0"
if "%APP_DIR:~-1%"=="\" set "APP_DIR=%APP_DIR:~0,-1%"

if exist "%APP_DIR%\server.js" goto :create_shortcut

set "APP_DIR=%USERPROFILE%\msu-damyo-okculuk"
echo =======================================================================
echo  MSU DAMYO Okculuk proje dosyalari hazirlaniyor:
echo  %APP_DIR%
echo =======================================================================

where git >nul 2>nul
if errorlevel 1 goto :download_zip

if exist "%APP_DIR%\.git" (
  git -C "%APP_DIR%" pull --ff-only
) else (
  git clone https://github.com/yasinphlvn/msu-damyo-okculuk.git "%APP_DIR%"
)
goto :create_shortcut

:download_zip
powershell -NoProfile -ExecutionPolicy Bypass -Command ^
  "$ErrorActionPreference = 'Stop';" ^
  "$appDir = Join-Path $env:USERPROFILE 'msu-damyo-okculuk';" ^
  "$zip = Join-Path $env:TEMP 'msu-damyo-okculuk.zip';" ^
  "$tmp = Join-Path $env:TEMP 'msu-damyo-extract';" ^
  "Invoke-WebRequest -UseBasicParsing -Uri 'https://github.com/yasinphlvn/msu-damyo-okculuk/archive/refs/heads/main.zip' -OutFile $zip;" ^
  "if (Test-Path $tmp) { Remove-Item $tmp -Recurse -Force };" ^
  "Expand-Archive -Path $zip -DestinationPath $tmp -Force;" ^
  "if (Test-Path $appDir) { Remove-Item $appDir -Recurse -Force };" ^
  "Move-Item (Join-Path $tmp 'msu-damyo-okculuk-main') $appDir;" ^
  "Remove-Item $zip, $tmp -Recurse -Force -ErrorAction SilentlyContinue"

:create_shortcut
if not exist "%APP_DIR%\START-FREE-ONLINE.bat" (
  echo [HATA] Proje dosyalari indirilemedi veya bulunamadi. Internet baglantinizi kontrol edin.
  pause
  exit /b 1
)

powershell -NoProfile -ExecutionPolicy Bypass -Command ^
  "$ErrorActionPreference = 'Stop';" ^
  "$appDir = $env:APP_DIR;" ^
  "$desktop = [Environment]::GetFolderPath('Desktop');" ^
  "$lnkPath = Join-Path $desktop 'MSU DAMYO Okculuk Baslat.lnk';" ^
  "$ws = New-Object -ComObject WScript.Shell;" ^
  "$sc = $ws.CreateShortcut($lnkPath);" ^
  "$sc.TargetPath = Join-Path $appDir 'START-FREE-ONLINE.bat';" ^
  "$sc.WorkingDirectory = $appDir;" ^
  "$sc.Description = 'MSU Deniz Astsubay MYO Okculuk Canli Skor Sistemi (Y.G APEX)';" ^
  "$sc.IconLocation = 'shell32.dll,13';" ^
  "$sc.Save();" ^
  "Write-Host ('[OK] Masaustu kisayolu olusturuldu: ' + $lnkPath)"

echo.
echo =======================================================================
echo  KURULUM TAMAMLANDI!
echo  Masaustunuzde "MSU DAMYO Okculuk Baslat" kisayolu hazir.
echo  Cift tikladiginizda sunucu + online HTTPS tuneli + QR paneli acilir.
echo =======================================================================
echo.
pause
