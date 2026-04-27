const { spawn } = require('child_process');

let child = null;
let stopping = false;

function start() {
  if (stopping) return;
  console.log('[watchdog] Запуск сервера...');
  child = spawn('node', ['server.js'], { stdio: 'inherit', cwd: __dirname });

  child.on('exit', (code, signal) => {
    if (stopping) return;
    console.log(`[watchdog] Сервер упал (код ${code ?? signal}), перезапуск через 2с...`);
    setTimeout(start, 2000);
  });
}

function stop() {
  stopping = true;
  if (child) child.kill();
  process.exit(0);
}

process.on('SIGTERM', stop);
process.on('SIGINT', stop);
process.on('SIGHUP', stop);

start();
