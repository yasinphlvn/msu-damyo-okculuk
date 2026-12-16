#!/bin/bash
set -e

SCRIPT_DIR="$(cd "$(dirname "$0")" && pwd)"
APP_DIR="$SCRIPT_DIR"

if [ ! -f "$APP_DIR/server.js" ]; then
  APP_DIR="$HOME/msu-damyo-okculuk"
  if [ -d "$APP_DIR/.git" ]; then
    git -C "$APP_DIR" pull --ff-only
  else
    git clone https://github.com/yasinphlvn/msu-damyo-okculuk.git "$APP_DIR"
  fi
fi

chmod +x "$APP_DIR/START-FREE-ONLINE.command"

DESKTOP_DIR="${XDG_DESKTOP_DIR:-$HOME/Desktop}"
mkdir -p "$DESKTOP_DIR"
SHORTCUT="$DESKTOP_DIR/MSU-DAMYO-Okculuk.desktop"

cat > "$SHORTCUT" <<EOF
[Desktop Entry]
Version=1.0
Type=Application
Name=MSÜ DAMYO Okçuluk Başlat
Comment=MSÜ Deniz Astsubay MYO Okçuluk Canlı Skor Sistemi (Y·G APEX)
Exec=bash -lc 'cd "$APP_DIR" && ./START-FREE-ONLINE.command'
Path=$APP_DIR
Terminal=true
Categories=Utility;
EOF

chmod +x "$SHORTCUT"
echo "✅ Masaüstü kısayolu oluşturuldu: $SHORTCUT"
