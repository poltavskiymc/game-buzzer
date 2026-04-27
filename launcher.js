'use strict';

const fs   = require('fs');
const path = require('path');
const os   = require('os');
const { execFileSync, execSync } = require('child_process');
const { networkInterfaces }      = require('os');

// ─── Helpers ──────────────────────────────────────────────────────────────────

function getLocalIP() {
  const nets = networkInterfaces();
  for (const addrs of Object.values(nets)) {
    for (const addr of addrs) {
      if (addr.family === 'IPv4' && !addr.internal) return addr.address;
    }
  }
  return null;
}

function copyDir(src, dst) {
  fs.mkdirSync(dst, { recursive: true });
  for (const entry of fs.readdirSync(src, { withFileTypes: true })) {
    const s = path.join(src, entry.name);
    const d = path.join(dst, entry.name);
    if (entry.isDirectory()) copyDir(s, d);
    else fs.writeFileSync(d, fs.readFileSync(s));
  }
}

// ─── Env ──────────────────────────────────────────────────────────────────────

const isPkg = typeof process.pkg !== 'undefined';

console.log('\n╔══════════════════════════╗');
console.log('║       Game Buzzer        ║');
console.log('╚══════════════════════════╝\n');

// ─── 1. Temp dir ──────────────────────────────────────────────────────────────

// In pkg mode: extract everything to a real temp dir (pkg virtual FS ≠ real FS).
// In dev mode: use project root as-is.
const tempDir = isPkg
  ? fs.mkdtempSync(path.join(os.tmpdir(), 'game-buzzer-'))
  : __dirname;

let cleanupDone = false;
function cleanup() {
  if (cleanupDone) return;
  cleanupDone = true;
  if (isPkg) {
    try { fs.rmSync(tempDir, { recursive: true, force: true }); } catch (_) {}
  }
}
process.on('exit',   cleanup);
process.on('SIGINT',  () => { cleanup(); process.exit(0); });
process.on('SIGTERM', () => { cleanup(); process.exit(0); });
process.on('SIGHUP',  () => { cleanup(); process.exit(0); });

// ─── 2. Extract public/ ───────────────────────────────────────────────────────

if (isPkg) {
  process.stdout.write('Распаковываю файлы...');
  copyDir(path.join(__dirname, 'public'), path.join(tempDir, 'public'));
  console.log(' ✓');
}

// ─── 3. Local IP ──────────────────────────────────────────────────────────────

const ip = getLocalIP();
if (!ip) {
  console.error('\n❌  Не удалось определить локальный IP. Проверь WiFi.\n');
  process.exit(1);
}
console.log(`Локальный IP: ${ip}`);

// ─── 4. mkcert + certs ────────────────────────────────────────────────────────

// Persistent CAROOT: root CA устанавливается один раз, хранится в ~/.config/game-buzzer/caroot
// Сертификат для текущего IP — во временной папке, удаляется при выходе.
const caRoot  = path.join(os.homedir(), '.config', 'game-buzzer', 'caroot');
const certsDir = path.join(tempDir, 'certs');
fs.mkdirSync(caRoot,   { recursive: true });
fs.mkdirSync(certsDir, { recursive: true });

if (isPkg) {
  const arch      = process.arch === 'arm64' ? 'arm64' : 'amd64';
  const mkcertSrc = path.join(__dirname, 'bin', `mkcert-${arch}`);
  const mkcertBin = path.join(tempDir, 'mkcert');

  fs.writeFileSync(mkcertBin, fs.readFileSync(mkcertSrc));
  fs.chmodSync(mkcertBin, 0o755);

  const mkcertEnv = { ...process.env, CAROOT: caRoot };

  // Устанавливаем корневой CA только если ещё не установлен
  const rootCaKey = path.join(caRoot, 'rootCA-key.pem');
  if (!fs.existsSync(rootCaKey)) {
    console.log('Первый запуск: устанавливаю корневой CA macOS...');
    console.log('(macOS попросит пароль — это нормально)\n');
    try {
      execFileSync(mkcertBin, ['-install'], { stdio: 'inherit', env: mkcertEnv });
    } catch (_) {
      console.log('\n⚠️  CA не установлен — сертификат будет самоподписанным.');
    }
  }

  // Генерируем сертификат для текущего IP
  process.stdout.write(`Выпускаю сертификат для ${ip}...`);
  let certOk = false;
  try {
    execFileSync(mkcertBin, [ip], { cwd: certsDir, env: mkcertEnv, stdio: 'pipe' });
    fs.renameSync(path.join(certsDir, `${ip}.pem`),      path.join(certsDir, 'cert.pem'));
    fs.renameSync(path.join(certsDir, `${ip}-key.pem`),  path.join(certsDir, 'key.pem'));
    certOk = true;
    console.log(' ✓');
  } catch (_) {
    console.log('\n⚠️  Сертификат не выпущен — работаем по HTTP (микрофон на телефонах может не работать).');
  }
}

// ─── 5. Start server ──────────────────────────────────────────────────────────

process.env.PUBLIC_DIR = path.join(tempDir, 'public');
process.env.CERTS_DIR  = certsDir;

console.log('\nЗапускаю сервер...\n');
require('./server.js');

// ─── 6. Open browser ─────────────────────────────────────────────────────────

if (isPkg) {
  const hasCert  = fs.existsSync(path.join(certsDir, 'cert.pem'));
  const proto    = hasCert ? 'https' : 'http';
  const adminUrl = `${proto}://localhost:3000/admin.html`;

  // Ждём, пока сервер ответит, но не дольше 15 секунд
  let attempts = 0;
  const tryOpen = setInterval(() => {
    attempts++;
    try {
      execSync(`curl -sk --max-time 1 "${adminUrl}" > /dev/null 2>&1`);
      clearInterval(tryOpen);
      execSync(`open "${adminUrl}"`);
      console.log(`Браузер открыт: ${adminUrl}`);
    } catch (_) {
      if (attempts >= 15) {
        clearInterval(tryOpen);
        // Открываем в любом случае
        try { execSync(`open "${adminUrl}"`); } catch (_2) {}
      }
    }
  }, 1000);
}
