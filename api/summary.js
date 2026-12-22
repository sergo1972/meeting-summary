import { handleSummary } from '../lib/handler.js';

// Точка входа для Vercel. Локально тот же обработчик вызывает server.js
export function POST(request) {
  return handleSummary(request);
}
