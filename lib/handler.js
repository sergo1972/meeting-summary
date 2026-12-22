import { AppError } from './errors.js';
import { summarize } from './summarize.js';

export const MAX_LENGTH = 100_000; // примерно три часа разговора

/** POST /api/summary: { text } → { summary, tasks } или { error: { code, message } } */
export async function handleSummary(request, summarizeText = summarize) {
  try {
    const text = await readText(request);
    return Response.json(await summarizeText(text));
  } catch (error) {
    const appError = error instanceof AppError ? error : new AppError('internal', error);
    // Текст встречи в лог не пишем: он может быть конфиденциальным
    if (appError.status >= 500) console.error(appError.code, appError.cause);
    return Response.json(
      { error: { code: appError.code, message: appError.message } },
      { status: appError.status },
    );
  }
}

async function readText(request) {
  let body;
  try {
    body = await request.json();
  } catch (error) {
    throw new AppError('bad_request', error);
  }

  if (typeof body?.text !== 'string') throw new AppError('bad_request');
  const text = body.text.trim();
  if (!text) throw new AppError('empty_text');
  if (text.length > MAX_LENGTH) throw new AppError('too_long');
  return text;
}
