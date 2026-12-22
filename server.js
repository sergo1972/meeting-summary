// Сервер для локального запуска и обычного хостинга. На Vercel он не нужен:
// там страницу отдаёт сам Vercel, а запросы принимает api/summary.js
import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { extname, join, normalize } from 'node:path';
import { fileURLToPath } from 'node:url';
import { handleSummary } from './lib/handler.js';

try {
  process.loadEnvFile();
} catch {
  // файла .env нет: берём переменные окружения
}

const PUBLIC_DIR = fileURLToPath(new URL('./public', import.meta.url));
const MAX_BODY_BYTES = 1_000_000;
const TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.woff2': 'font/woff2',
};

export function createApp(handler = handleSummary) {
  return createServer(async (req, res) => {
    try {
      const { pathname } = new URL(req.url, 'http://localhost');
      if (pathname === '/api/summary') {
        if (req.method !== 'POST') return res.writeHead(405, { allow: 'POST' }).end();
        await callHandler(req, res, handler);
      } else {
        await sendFile(pathname, res);
      }
    } catch (error) {
      console.error(error);
      if (!res.headersSent) res.writeHead(500);
      res.end();
    }
  });
}

async function callHandler(req, res, handler) {
  const chunks = [];
  let size = 0;
  for await (const chunk of req) {
    size += chunk.length;
    if (size > MAX_BODY_BYTES) return res.writeHead(413, { connection: 'close' }).end();
    chunks.push(chunk);
  }
  const request = new Request('http://localhost/api/summary', {
    method: 'POST',
    body: Buffer.concat(chunks),
  });
  const response = await handler(request);
  res.writeHead(response.status, Object.fromEntries(response.headers));
  res.end(await response.text());
}

async function sendFile(pathname, res) {
  const path = join(PUBLIC_DIR, normalize(pathname === '/' ? '/index.html' : pathname));
  try {
    const file = await readFile(path);
    res.writeHead(200, { 'content-type': TYPES[extname(path)] ?? 'application/octet-stream' });
    res.end(file);
  } catch {
    res.writeHead(404, { 'content-type': 'text/plain; charset=utf-8' }).end('Не найдено');
  }
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const port = process.env.PORT || 3000;
  createApp().listen(port, () => console.log(`Открывайте http://localhost:${port}`));
}
