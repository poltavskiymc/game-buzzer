#!/bin/bash

# Переходим в папку скрипта — чтобы работал двойной клик из Finder
cd "$(dirname "$0")"

echo ""
echo "╔══════════════════════════╗"
echo "║       Game Buzzer        ║"
echo "╚══════════════════════════╝"
echo ""

# ── Зависимости ───────────────────────────────────────────────────

if ! command -v node &>/dev/null; then
  echo "❌  Node.js не найден."
  echo "    Установи с https://nodejs.org"
  read -rp "Нажми Enter для выхода..."
  exit 1
fi

if ! command -v mkcert &>/dev/null; then
  echo "❌  mkcert не найден."
  echo "    Установи: brew install mkcert"
  read -rp "Нажми Enter для выхода..."
  exit 1
fi

# ── Локальный IP ──────────────────────────────────────────────────

IP=""
for iface in en0 en1 en2 en3; do
  IP=$(ipconfig getifaddr "$iface" 2>/dev/null || true)
  [ -n "$IP" ] && break
done

if [ -z "$IP" ]; then
  echo "❌  Не удалось определить локальный IP."
  echo "    Проверь WiFi подключение."
  read -rp "Нажми Enter для выхода..."
  exit 1
fi
echo "📡  IP: $IP"

# ── Сертификаты ───────────────────────────────────────────────────

NEED_CERT=true

if [ -f "certs/cert.pem" ]; then
  CERT_IP=$(openssl x509 -in certs/cert.pem -noout -text 2>/dev/null \
    | grep -oE 'IP Address:[0-9.]+' | head -1 | sed 's/IP Address://')
  if [ "$CERT_IP" = "$IP" ]; then
    echo "✅  Сертификат актуален ($IP)"
    NEED_CERT=false
  else
    echo "🔄  IP изменился ($CERT_IP → $IP), перевыпускаем..."
  fi
else
  echo "🔐  Сертификат не найден, создаём..."
fi

if [ "$NEED_CERT" = true ]; then
  mkdir -p certs

  # mkcert -install добавляет корневой CA в доверенные (нужен один раз)
  mkcert -install 2>/dev/null

  TMPWORK=$(mktemp -d)
  pushd "$TMPWORK" > /dev/null
  mkcert "$IP"
  popd > /dev/null

  mv "$TMPWORK/${IP}.pem"     certs/cert.pem
  mv "$TMPWORK/${IP}-key.pem" certs/key.pem
  rm -rf "$TMPWORK"

  echo "✅  Сертификат выпущен"
fi

# ── npm install ───────────────────────────────────────────────────

if [ ! -d "node_modules" ]; then
  echo "📦  Устанавливаем зависимости npm..."
  npm install --silent
  echo "✅  Зависимости установлены"
fi

# ── Открываем браузер как только сервер ответит ───────────────────

ADMIN_URL="https://$IP:3000/admin.html"
(
  for i in $(seq 1 20); do
    if curl -sk "$ADMIN_URL" > /dev/null 2>&1; then
      open "$ADMIN_URL"
      echo "🌐  Браузер открыт: $ADMIN_URL"
      break
    fi
    sleep 1
  done
) &

# ── Запуск сервера (с watchdog) ───────────────────────────────────

echo ""
echo "🚀  Сервер запущен. Закрой это окно чтобы остановить."
echo ""

node restart.js
