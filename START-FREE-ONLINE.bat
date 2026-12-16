@echo off
title MSU Deniz Astsubay MYO Okculuk - Canli Skor Sistemi (Y.G APEX)
cd /d "%~dp0"

echo =======================================================================
echo  MSU DAMYO Okculuk Baslatiliyor...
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
