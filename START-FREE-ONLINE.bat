@echo off
title OKZAR Canli Okculuk Skoru
cd /d "%~dp0"

echo =======================================================================
echo  OKZAR Baslatiliyor...
echo  Klasor: %CD%
echo =======================================================================

where node >nul 2>nul
if errorlevel 1 (
  echo.
  echo [HATA] Node.js PATH icinde bulunamadi!
  echo Lutfen https://nodejs.org adresinden Node.js LTS kurup bilgisayari yeniden baslatin.
  echo.
  pause
  exit /b 1
)

node -v
node scripts\launch-online.js
echo.
echo [BILGI] Sunucu durduruldu. Pencereyi kapatmak icin bir tusa basin...
pause
