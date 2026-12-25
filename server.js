// Serves the app and relays encrypted messages between group members. Stores nothing, logs nothing.
const http = require('http'), fs = require('fs'), path = require('path'), { WebSocketServer } = require('ws');
const TYPES = { 'index.html': 'text/html', 'style.css': 'text/css', 'app.js': 'text/javascript', 'sync.js': 'text/javascript', 'sw.js': 'text/javascript', 'manifest.json': 'application/manifest+json', 'icon.svg': 'image/svg+xml' };
const server = http.createServer((req, res) => {
  const file = req.url.split('?')[0].slice(1) || 'index.html';
  if (!Object.hasOwn(TYPES, file)) { res.writeHead(404); return res.end('Not found'); }
  res.writeHead(200, { 'content-type': TYPES[file] + '; charset=utf-8', 'cache-control': 'no-cache', 'referrer-policy': 'no-referrer' });
  fs.createReadStream(path.join(__dirname, file)).pipe(res);
});
const rooms = new Map();
const wss = new WebSocketServer({ server, maxPayload: 8 * 1024 * 1024 });
const count = room => room.forEach(c => c.send(JSON.stringify({ n: room.size })));
wss.on('connection', (ws, req) => {
  const id = new URL(req.url, 'http://x').searchParams.get('room') || '';
  if (!/^[a-f0-9]{64}$/.test(id)) return ws.close();
  const room = rooms.get(id) || new Set();
  if (room.size >= 100) return ws.close();
  rooms.set(id, room.add(ws)); ws.alive = true; count(room);
  ws.on('pong', () => ws.alive = true);
  ws.on('error', () => {});
  ws.on('message', (data, binary) => { if (binary) room.forEach(c => c !== ws && c.send(data)); });
  ws.on('close', () => { room.delete(ws); if (room.size) count(room); else rooms.delete(id); });
});
setInterval(() => wss.clients.forEach(c => { if (!c.alive) return c.terminate(); c.alive = false; c.ping(); }), 30000);
server.listen(process.env.PORT || 3000);
