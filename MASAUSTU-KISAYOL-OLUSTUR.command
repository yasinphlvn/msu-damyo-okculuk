#!/bin/bash
set -e

SCRIPT_DIR="$(cd "$(dirname "$0")" && pwd)"
APP_DIR="$SCRIPT_DIR"

if [ ! -f "$APP_DIR/server.js" ]; then
  APP_DIR="$HOME/msu-damyo-okculuk"
  echo "Proje dosyaları hazırlanıyor: $APP_DIR"
  if command -v git >/dev/null 2>&1; then
    if [ -d "$APP_DIR/.git" ]; then
      git -C "$APP_DIR" pull --ff-only
    else
      git clone https://github.com/yasinphlvn/msu-damyo-okculuk.git "$APP_DIR"
    fi
  else
    TMP_ZIP="$(mktemp /tmp/msu-damyo.XXXXXX.zip)"
    TMP_DIR="$(mktemp -d /tmp/msu-damyo-extract.XXXXXX)"
    curl -fsSL "https://github.com/yasinphlvn/msu-damyo-okculuk/archive/refs/heads/main.zip" -o "$TMP_ZIP"
    unzip -q "$TMP_ZIP" -d "$TMP_DIR"
    rm -rf "$APP_DIR"
    mv "$TMP_DIR/msu-damyo-okculuk-main" "$APP_DIR"
    rm -rf "$TMP_ZIP" "$TMP_DIR"
  fi
fi

chmod +x "$APP_DIR/START-FREE-ONLINE.command"

SHORTCUT="$HOME/Desktop/MSU-DAMYO-Okculuk-Baslat.command"
cat > "$SHORTCUT" <<EOF
#!/bin/bash
cd "$APP_DIR"
exec "./START-FREE-ONLINE.command"
EOF
chmod +x "$SHORTCUT"

echo ""
echo "======================================================================="
echo " ✅ Masaüstü kısayolu oluşturuldu:"
echo "    $SHORTCUT"
echo " Çift tıkladığınızda sunucu + online HTTPS linki + QR paneli açılır."
echo "======================================================================="
echo ""
read -r -p "Kapatmak için Enter'a basın..."
