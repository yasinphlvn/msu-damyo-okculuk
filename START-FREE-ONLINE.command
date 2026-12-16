#!/bin/bash
cd "$(dirname "$0")"

echo "======================================================================="
echo " MSU Deniz Astsubay MYO Okçuluk Takımı — Canlı Skor Sistemi (Y·G APEX)"
echo " Designed by Dr. Yasin Gökşin"
echo "======================================================================="
echo ""

if ! command -v node >/dev/null 2>&1; then
  echo "[HATA] Node.js kurulu değil. https://nodejs.org üzerinden kurun."
  exit 1
fi

if [ ! -d "node_modules" ]; then
  npm install
fi

node server.js &
SERVER_PID=$!
trap "kill $SERVER_PID 2>/dev/null" EXIT
sleep 2

echo "Ücretsiz online HTTPS bağlantısı açılıyor..."
npx -y cloudflared tunnel --url http://localhost:3000
