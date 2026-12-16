@echo off
title MSU Deniz Astsubay MYO Okculuk - Canli Skor Sistemi (Y.G APEX)
cd /d "%~dp0"

echo =======================================================================
echo  MSU Deniz Astsubay MYO Okculuk Takimi - Canli Skor Sistemi
echo  Brand: Y.G APEX - Designed by Dr. Yasin Goksin
echo =======================================================================
echo.

where node >nul 2>nul
if %errorlevel% neq 0 (
  echo [HATA] Bu bilgisayarda Node.js kurulu degil.
  echo Lutfen https://nodejs.org adresinden Node.js LTS kurup tekrar calistirin.
  pause
  exit /b 1
)

if not exist "node_modules" (
  echo Bagimliliklar kuruluyor (yalnizca ilk calistirmada)...
  call npm install
)

echo Sunucu 3000 portunda baslatiliyor...
start "MSU DAMYO Okculuk Sunucu" cmd /k "node server.js"
timeout /t 2 /nobreak >nul

echo.
echo UCRETSIZ Online HTTPS Baglantisi (Cloudflare Tunnel) aciliyor...
echo Asagida cikacak https://....trycloudflare.com linkini sporcularla paylasin!
echo - Sporcular telefondan linki acip Ad Soyad + Stil secerek hemen baslar
echo - Yonetici Paneli: ayni linkte "Yonetici Girisi" (Varsayilan PIN: 2026)
echo.
npx -y cloudflared tunnel --url http://localhost:3000
pause
