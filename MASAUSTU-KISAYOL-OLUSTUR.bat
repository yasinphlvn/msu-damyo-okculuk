@echo off
chcp 65001 >nul
title MSU DAMYO Okculuk — Masaustu Kisayol Kurucu
setlocal

set "APP_DIR=%~dp0"
if "%APP_DIR:~-1%"=="\" set "APP_DIR=%APP_DIR:~0,-1%"

if not exist "%APP_DIR%\server.js" (
  set "APP_DIR=%USERPROFILE%\msu-damyo-okculuk"
  echo =======================================================================
  echo  MSU DAMYO Okculuk proje dosyalari hazirlaniyor:
  echo  %APP_DIR%
  echo =======================================================================
  where git >nul 2>nul
  if %errorlevel% equ 0 (
    if exist "%APP_DIR%\.git" (
      git -C "%APP_DIR%" pull --ff-only
    ) else (
      git clone https://github.com/yasinphlvn/msu-damyo-okculuk.git "%APP_DIR%"
    )
  ) else (
    powershell -NoProfile -ExecutionPolicy Bypass -Command ^
      "$zip = Join-Path $env:TEMP 'msu-damyo-okculuk.zip';" ^
      "$tmp = Join-Path $env:TEMP 'msu-damyo-extract';" ^
      "Invoke-WebRequest -Uri 'https://github.com/yasinphlvn/msu-damyo-okculuk/archive/refs/heads/main.zip' -OutFile $zip;" ^
      "if (Test-Path $tmp) { Remove-Item $tmp -Recurse -Force };" ^
      "Expand-Archive -Path $zip -DestinationPath $tmp -Force;" ^
      "if (Test-Path '%APP_DIR%') { Remove-Item '%APP_DIR%' -Recurse -Force };" ^
      "Move-Item (Join-Path $tmp 'msu-damyo-okculuk-main') '%APP_DIR%';" ^
      "Remove-Item $zip, $tmp -Recurse -Force -ErrorAction SilentlyContinue"
  )
)

if not exist "%APP_DIR%\START-FREE-ONLINE.bat" (
  echo [HATA] Proje dosyalari indirilemedi veya bulunamadi. Internet baglantinizi kontrol edin.
  pause
  exit /b 1
)

powershell -NoProfile -ExecutionPolicy Bypass -Command ^
  "$desktop = [Environment]::GetFolderPath('Desktop');" ^
  "$lnkPath = Join-Path $desktop 'MSU DAMYO Okculuk Baslat.lnk';" ^
  "$ws = New-Object -ComObject WScript.Shell;" ^
  "$sc = $ws.CreateShortcut($lnkPath);" ^
  "$sc.TargetPath = Join-Path '%APP_DIR%' 'START-FREE-ONLINE.bat';" ^
  "$sc.WorkingDirectory = '%APP_DIR%';" ^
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
