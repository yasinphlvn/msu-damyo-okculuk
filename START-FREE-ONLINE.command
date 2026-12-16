#!/bin/bash
cd "$(dirname "$0")"

if ! command -v node >/dev/null 2>&1; then
  echo "[HATA] Node.js kurulu değil. https://nodejs.org üzerinden Node.js LTS kurup tekrar deneyin."
  read -r -p "Kapatmak için Enter'a basın..."
  exit 1
fi

if [ ! -d "node_modules" ]; then
  echo "Bağımlılıklar kuruluyor (yalnızca ilk çalıştırmada)..."
  npm install
fi

node scripts/launch-online.js
