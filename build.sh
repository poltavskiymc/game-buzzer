#!/bin/bash
set -euo pipefail

# ──────────────────────────────────────────────────────────────────────────────
# build.sh — собирает standalone macOS-бинарник и .app-бандл
#
# Результат:
#   dist/game-buzzer-arm64        — для Apple Silicon
#   dist/game-buzzer-x64          — для Intel Mac
#   dist/GameBuzzer.app           — .app-бандл (двойной клик в Finder, оба бинарника внутри)
#   dist/GameBuzzer.app.zip       — архив для передачи
#
# Примечание: lipo с pkg-бинарниками не работает — pkg вшивает снапшот в конец
# бинарника, lipo его ломает. Используем arch-детект в shell-лончере .app.
# ──────────────────────────────────────────────────────────────────────────────

MKCERT_VERSION="v1.4.4"
MKCERT_BASE="https://github.com/FiloSottile/mkcert/releases/download/${MKCERT_VERSION}"

cd "$(dirname "$0")"

echo ""
echo "╔══════════════════════════╗"
echo "║    Game Buzzer Build     ║"
echo "╚══════════════════════════╝"
echo ""

# ── 1. npm install ────────────────────────────────────────────────────────────

echo "▶ npm install..."
npm install --silent
echo "  ✓ зависимости установлены"

# ── 2. mkcert бинарники ───────────────────────────────────────────────────────

mkdir -p bin dist

download_mkcert() {
  local arch="$1"
  local dest="bin/mkcert-${arch}"
  if [ -f "$dest" ]; then
    echo "  ✓ mkcert-${arch} уже есть, пропускаю"
    return
  fi
  echo "  ↓ скачиваю mkcert-${arch}..."
  curl -fsSL "${MKCERT_BASE}/mkcert-${MKCERT_VERSION}-darwin-${arch}" -o "$dest"
  chmod +x "$dest"
  echo "  ✓ mkcert-${arch} сохранён"
}

echo "▶ Загружаю mkcert..."
download_mkcert "arm64"
download_mkcert "amd64"

# ── 3. pkg — два бинарника ────────────────────────────────────────────────────

echo "▶ Собираю бинарники через pkg..."
npx --yes @yao-pkg/pkg . \
  --target node18-macos-arm64 \
  --output dist/game-buzzer-arm64

npx @yao-pkg/pkg . \
  --target node18-macos-x64 \
  --output dist/game-buzzer-x64

echo "  ✓ dist/game-buzzer-arm64"
echo "  ✓ dist/game-buzzer-x64"

# ── 4. .app bundle ────────────────────────────────────────────────────────────
# Оба бинарника кладём в Resources/, shell-лончер выбирает по uname -m.
# lipo НЕ используем: pkg вшивает снапшот в конец бинарника — lipo его ломает.

echo "▶ Собираю GameBuzzer.app..."

APP="dist/GameBuzzer.app"
rm -rf "$APP"
mkdir -p "$APP/Contents/MacOS"
mkdir -p "$APP/Contents/Resources"

# Оба бинарника
cp dist/game-buzzer-arm64 "$APP/Contents/Resources/game-buzzer-arm64"
cp dist/game-buzzer-x64   "$APP/Contents/Resources/game-buzzer-x64"

# Info.plist
cat > "$APP/Contents/Info.plist" << 'EOF'
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN"
  "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>CFBundleName</key>              <string>GameBuzzer</string>
  <key>CFBundleIdentifier</key>        <string>com.game-buzzer.app</string>
  <key>CFBundleVersion</key>           <string>1.0.0</string>
  <key>CFBundleExecutable</key>        <string>GameBuzzer</string>
  <key>CFBundlePackageType</key>       <string>APPL</string>
  <key>CFBundleSignature</key>         <string>????</string>
  <key>LSMinimumSystemVersion</key>    <string>11.0</string>
  <key>LSUIElement</key>               <false/>
  <key>NSHighResolutionCapable</key>   <true/>
</dict>
</plist>
EOF

# Launcher-скрипт: выбирает нужный бинарник по архитектуре, открывает Terminal
cat > "$APP/Contents/MacOS/GameBuzzer" << 'LAUNCHER'
#!/bin/bash
RES="$(dirname "$0")/../Resources"
if [ "$(uname -m)" = "arm64" ]; then
  BINARY="$RES/game-buzzer-arm64"
else
  BINARY="$RES/game-buzzer-x64"
fi
xattr -d com.apple.quarantine "$BINARY" 2>/dev/null || true
osascript << APPLESCRIPT
tell application "Terminal"
  activate
  do script "exec '$BINARY'"
end tell
APPLESCRIPT
LAUNCHER

chmod +x "$APP/Contents/MacOS/GameBuzzer"

echo "  ✓ $APP"

# ── 5. Снимаем карантин ───────────────────────────────────────────────────────

xattr -d com.apple.quarantine "$APP/Contents/Resources/game-buzzer-arm64" 2>/dev/null || true
xattr -d com.apple.quarantine "$APP/Contents/Resources/game-buzzer-x64"   2>/dev/null || true
xattr -d com.apple.quarantine dist/game-buzzer-arm64 2>/dev/null || true
xattr -d com.apple.quarantine dist/game-buzzer-x64  2>/dev/null || true

# ── 7. Zip для передачи ───────────────────────────────────────────────────────

echo "▶ Упаковываю в архив..."
cd dist
zip -qr GameBuzzer.app.zip GameBuzzer.app
cd ..
echo "  ✓ dist/GameBuzzer.app.zip"

# ── Итог ──────────────────────────────────────────────────────────────────────

echo ""
echo "═══════════════════════════════════════"
echo "  Готово!"
echo ""
echo "  Запуск двойным кликом:"
echo "    dist/GameBuzzer.app"
echo ""
echo "  Передать на другой Mac:"
echo "    dist/GameBuzzer.app.zip"
echo ""
ARM_SIZE=$(du -sh dist/game-buzzer-arm64 2>/dev/null | cut -f1 || echo "?")
X64_SIZE=$(du -sh dist/game-buzzer-x64  2>/dev/null | cut -f1 || echo "?")
echo "  Размер arm64: ${ARM_SIZE}  |  x64: ${X64_SIZE}"
echo "═══════════════════════════════════════"
echo ""
