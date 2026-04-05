'use strict';

const http = require('http');
const fs = require('fs');
const path = require('path');

const ROOT = path.resolve(__dirname);
const DATA_DIR = path.join(ROOT, 'data');
const BOOKINGS_FILE = path.join(DATA_DIR, 'bookings.json');

const TRIP_CITIES = ['Свободный', 'Благовещенск', 'Февральск', 'Белогорск'];

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.gif': 'image/gif',
  '.webp': 'image/webp',
  '.svg': 'image/svg+xml',
  '.ico': 'image/x-icon',
};

function tripTimeAllowed(fromCity, departureSlot) {
  const opts = [];
  if (fromCity === 'Благовещенск') {
    opts.push('06:00|Благовещенск', '15:00|Благовещенск');
  } else if (fromCity === 'Февральск') {
    opts.push('08:30|Февральск', '15:00|Февральск');
  } else if (fromCity === 'Свободный' || fromCity === 'Белогорск') {
    opts.push('06:00|Благовещенск', '15:00|Благовещенск', '08:30|Февральск', '15:00|Февральск');
  }
  return opts.includes(departureSlot);
}

function readBookings() {
  try {
    const raw = fs.readFileSync(BOOKINGS_FILE, 'utf8');
    const arr = JSON.parse(raw);
    return Array.isArray(arr) ? arr : [];
  } catch (e) {
    return [];
  }
}

function writeBookings(list) {
  if (!fs.existsSync(DATA_DIR)) fs.mkdirSync(DATA_DIR, { recursive: true });
  fs.writeFileSync(BOOKINGS_FILE, JSON.stringify(list, null, 2), 'utf8');
}

function nextId(list) {
  let max = 0;
  for (let i = 0; i < list.length; i++) {
    const id = Number(list[i].id) || 0;
    if (id > max) max = id;
  }
  return max + 1;
}

function parseBody(req) {
  return new Promise((resolve, reject) => {
    let body = '';
    req.on('data', (chunk) => {
      body += chunk;
      if (body.length > 65536) {
        reject(new Error('too large'));
        req.destroy();
      }
    });
    req.on('end', () => {
      try {
        resolve(body ? JSON.parse(body) : {});
      } catch (e) {
        reject(e);
      }
    });
    req.on('error', reject);
  });
}

function sendJson(res, status, obj) {
  const data = JSON.stringify(obj);
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Content-Length': Buffer.byteLength(data),
  });
  res.end(data);
}

function safeJoin(root, requestPath) {
  const decoded = decodeURIComponent(requestPath.split('?')[0]);
  if (decoded.includes('\0')) return null;
  const rel = path.normalize(decoded).replace(/^(\.\.(\/|\\|$))+/, '');
  const full = path.join(root, rel);
  if (!full.startsWith(root)) return null;
  return full;
}

function serveStatic(req, res) {
  let urlPath = req.url.split('?')[0];
  if (urlPath === '/' || urlPath === '') urlPath = '/index.html';

  const filePath = safeJoin(ROOT, urlPath);
  if (!filePath) {
    res.writeHead(403);
    return res.end('Forbidden');
  }

  fs.readFile(filePath, (err, data) => {
    if (err) {
      res.writeHead(404);
      return res.end('Not found');
    }
    const ext = path.extname(filePath).toLowerCase();
    const type = MIME[ext] || 'application/octet-stream';
    res.writeHead(200, { 'Content-Type': type });
    res.end(data);
  });
}

const server = http.createServer(async (req, res) => {
  const urlPath = req.url.split('?')[0];

  if (req.method === 'GET' && urlPath === '/api/bookings') {
    try {
      const rows = readBookings().slice().sort((a, b) => (b.id || 0) - (a.id || 0));
      sendJson(res, 200, rows);
    } catch (e) {
      console.error(e);
      sendJson(res, 500, { error: 'Ошибка чтения заявок' });
    }
    return;
  }

  if (req.method === 'POST' && urlPath === '/api/bookings') {
    let body;
    try {
      body = await parseBody(req);
    } catch (e) {
      return sendJson(res, 400, { error: 'Некорректные данные' });
    }

    const passenger = String(body.passenger || '').trim().slice(0, 120);
    const fromCity = String(body.from || '').trim();
    const toCity = String(body.to || '').trim();
    const roundTrip = Boolean(body.roundTrip);
    const departureSlot = String(body.departureSlot || '').trim();
    const phone = String(body.phone || '').replace(/\D/g, '').slice(0, 15);

    if (!passenger) return sendJson(res, 400, { error: 'Не указан пассажир' });
    if (!TRIP_CITIES.includes(fromCity) || !TRIP_CITIES.includes(toCity)) {
      return sendJson(res, 400, { error: 'Некорректные пункты маршрута' });
    }
    if (fromCity === toCity) {
      return sendJson(res, 400, { error: 'Откуда и куда не должны совпадать' });
    }
    if (!tripTimeAllowed(fromCity, departureSlot)) {
      return sendJson(res, 400, { error: 'Некорректное время рейса' });
    }

    const createdAt = new Date().toLocaleString('ru-RU', { dateStyle: 'short', timeStyle: 'short' });
    const list = readBookings();
    const entry = {
      id: nextId(list),
      passenger,
      from: fromCity,
      to: toCity,
      roundTrip,
      departureSlot,
      phone,
      createdAt,
    };
    list.push(entry);
    try {
      writeBookings(list);
    } catch (e) {
      console.error(e);
      return sendJson(res, 500, { error: 'Не удалось сохранить заявку' });
    }
    return sendJson(res, 200, { ok: true, ...entry });
  }

  serveStatic(req, res);
});

const PORT = Number(process.env.PORT) || 3000;
const HOST = process.env.HOST || '0.0.0.0';
server.listen(PORT, HOST, () => {
  console.log('Сайт доступен по адресу порта ' + PORT + ' (с localhost и из сети)');
  console.log('Заявки сохраняются в файл: ' + BOOKINGS_FILE);
});
