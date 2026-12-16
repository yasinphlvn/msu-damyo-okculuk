@echo off
chcp 65001 >nul
title MSU Deniz Astsubay MYO Okculuk - Canli Skor Sistemi (Y.G APEX)
cd /d "%~dp0"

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

node scripts\launch-online.js
pause
