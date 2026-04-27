const express = require('express');
const { WebSocketServer } = require('ws');
const https = require('https');
const http = require('http');
const fs = require('fs');
const path = require('path');
const QRCode = require('qrcode');
const { networkInterfaces } = require('os');

const MAX_PLAYERS = 6;

const app = express();
const PUBLIC_DIR = process.env.PUBLIC_DIR || path.join(__dirname, 'public');
app.use(express.static(PUBLIC_DIR));

// Local network IPs (for admin QR when opened via localhost)
app.get('/ips', (req, res) => {
  const nets = networkInterfaces();
  const ips = [];
  for (const addrs of Object.values(nets)) {
    for (const addr of addrs) {
      if (addr.family === 'IPv4' && !addr.internal) ips.push(addr.address);
    }
  }
  res.json({ ips });
});

// QR code for player URL
app.get('/qr', async (req, res) => {
  const url = req.query.url;
  if (!url) return res.sendStatus(400);
  try {
    const png = await QRCode.toBuffer(url, { width: 220, margin: 2 });
    res.set('Content-Type', 'image/png');
    res.send(png);
  } catch {
    res.sendStatus(500);
  }
});

// List soundboard files from public/sounds/
app.get('/sounds', (req, res) => {
  const dir = path.join(PUBLIC_DIR, 'sounds');
  try {
    const files = fs.readdirSync(dir)
      .filter(f => /\.(mp3|wav|ogg|m4a|aac)$/i.test(f))
      .sort();
    res.json({ files });
  } catch {
    res.json({ files: [] });
  }
});

// Serve saved audio by player id
app.get('/audio/:id', (req, res) => {
  const player = [...players.values()].find(p => p.id === req.params.id);
  if (!player?.audio) return res.sendStatus(404);
  res.set('Content-Type', detectAudioType(player.audio));
  res.send(player.audio);
});

const CERTS_DIR = process.env.CERTS_DIR || path.join(__dirname, 'certs');
const certsExist =
  fs.existsSync(path.join(CERTS_DIR, 'key.pem')) &&
  fs.existsSync(path.join(CERTS_DIR, 'cert.pem'));

const server = certsExist
  ? https.createServer(
      {
        key:  fs.readFileSync(path.join(CERTS_DIR, 'key.pem')),
        cert: fs.readFileSync(path.join(CERTS_DIR, 'cert.pem')),
      },
      app
    )
  : http.createServer(app);

const wss = new WebSocketServer({ server });

const players = new Map(); // ws → { id, name, audio }
let adminWs = null;
let idCounter = 0;
let exclusiveMode = true; // только первый buzz проигрывается
let buzzLocked = false;   // кто-то уже нажал в этом раунде

wss.on('connection', (ws) => {
  // Send current player list immediately so scoreboard/new clients get state right away
  const list = [...players.values()].map(p => ({
    id: p.id, name: p.name, hasAudio: !!p.audio, score: p.score || 0,
  }));
  ws.send(JSON.stringify({ type: 'players', list }));

  ws.on('message', (data, isBinary) => {
    // Binary — аудиоданные от игрока
    if (isBinary) {
      const player = players.get(ws);
      if (!player) return;
      player.audio = data;
      ws.send(JSON.stringify({ type: 'audio_saved' }));
      broadcastPlayerList();
      return;
    }

    let msg;
    try { msg = JSON.parse(data.toString()); } catch { return; }

    switch (msg.type) {
      case 'admin':
        adminWs = ws;
        broadcastPlayerList();
        broadcastState();
        break;

      case 'reset_buzz':
        buzzLocked = false;
        broadcastState();
        break;

      case 'score_update': {
        const target = [...players.values()].find(p => p.id === msg.id);
        if (target) {
          target.score = (target.score || 0) + msg.delta;
          broadcastPlayerList();
        }
        break;
      }

      case 'toggle_exclusive':
        exclusiveMode = !exclusiveMode;
        buzzLocked = false;
        broadcastState();
        break;

      case 'join': {
        if (players.size >= MAX_PLAYERS) {
          ws.send(JSON.stringify({ type: 'error', text: `Игра заполнена (макс. ${MAX_PLAYERS} игроков)` }));
          return;
        }
        const id = String(++idCounter);
        players.set(ws, { id, name: msg.name.trim(), audio: null, score: 0 });
        ws.send(JSON.stringify({ type: 'joined', id }));
        broadcastPlayerList();
        break;
      }

      case 'play_sound': {
        // Soundboard pad pressed — forward to admin to play through computer speakers
        if (!msg.file || typeof msg.file !== 'string' || /[/\\]/.test(msg.file)) break;
        if (adminWs?.readyState === 1) {
          adminWs.send(JSON.stringify({ type: 'play_sound', file: msg.file }));
        }
        break;
      }

      case 'stop_sound': {
        // Stop soundboard playback on admin side
        if (adminWs?.readyState === 1) {
          adminWs.send(JSON.stringify({ type: 'stop_sound' }));
        }
        break;
      }

      case 'buzz': {
        const player = players.get(ws);
        if (!player?.audio) {
          ws.send(JSON.stringify({ type: 'error', text: 'Сначала запиши звук!' }));
          return;
        }
        if (exclusiveMode && buzzLocked) {
          ws.send(JSON.stringify({ type: 'error', text: 'Опоздал! Кто-то уже нажал.' }));
          return;
        }
        if (exclusiveMode) buzzLocked = true;
        if (adminWs?.readyState === 1) {
          adminWs.send(JSON.stringify({ type: 'play', name: player.name, id: player.id }));
        }
        if (exclusiveMode) broadcastState();
        break;
      }
    }
  });

  ws.on('close', () => {
    players.delete(ws);
    if (adminWs === ws) adminWs = null;
    broadcastPlayerList();
  });
});

function broadcastState() {
  if (adminWs?.readyState === 1) {
    adminWs.send(JSON.stringify({ type: 'state', exclusiveMode, buzzLocked }));
  }
}

function broadcastPlayerList() {
  const list = [...players.values()].map(p => ({
    id: p.id,
    name: p.name,
    hasAudio: !!p.audio,
    score: p.score || 0,
  }));
  const msg = JSON.stringify({ type: 'players', list });
  wss.clients.forEach(client => {
    if (client.readyState === 1) client.send(msg);
  });
}

function detectAudioType(buf) {
  // WAV magic: RIFF
  if (buf[0] === 0x52 && buf[1] === 0x49 && buf[2] === 0x46 && buf[3] === 0x46) return 'audio/wav';
  return 'audio/webm';
}

const PORT = 3000;
server.listen(PORT, '0.0.0.0', () => {
  const proto = certsExist ? 'https' : 'http';
  console.log('\n=== Game Buzzer ===');
  console.log(`Режим: ${certsExist ? 'HTTPS (микрофон работает)' : 'HTTP (микрофон на телефонах может не работать — см. README)'}`);
  const nets = networkInterfaces();
  const localIps = [];
  for (const addrs of Object.values(nets)) {
    for (const addr of addrs) {
      if (addr.family === 'IPv4' && !addr.internal) localIps.push(addr.address);
    }
  }

  console.log('\nАдмин (открыть на компе):');
  console.log(`  ${proto}://localhost:${PORT}/admin.html`);
  console.log('\nТабло счёта (вывести на экран):');
  console.log(`  ${proto}://localhost:${PORT}/scoreboard.html`);
  console.log('\nСаундборд (открыть на телефоне ведущего):');
  for (const ip of localIps) {
    console.log(`  ${proto}://${ip}:${PORT}/soundboard.html`);
  }
  console.log('\nИгроки (открыть на телефоне):');
  for (const ip of localIps) {
    console.log(`  ${proto}://${ip}:${PORT}`);
  }
  console.log('');
});
