import assert from 'node:assert/strict';
import { test } from 'node:test';
import { AppError } from '../lib/errors.js';
import { handleSummary, MAX_LENGTH } from '../lib/handler.js';

const post = (body) =>
  new Request('http://localhost/api/summary', { method: 'POST', body: JSON.stringify(body) });
const mustNotRun = () => assert.fail('модель не должна вызываться');

test('возвращает резюме и задачи', async () => {
  const answer = { summary: 'Релиз в пятницу.', tasks: [] };
  const response = await handleSummary(post({ text: '  Выпускаем в пятницу  ' }), async (text) => {
    assert.equal(text, 'Выпускаем в пятницу');
    return answer;
  });
  assert.equal(response.status, 200);
  assert.deepEqual(await response.json(), answer);
});

for (const [name, body, status, code] of [
  ['пустой текст', { text: ' \n\t ' }, 400, 'empty_text'],
  ['нет поля text', {}, 400, 'bad_request'],
  ['text не строка', { text: 5 }, 400, 'bad_request'],
  ['слишком длинный текст', { text: 'а'.repeat(MAX_LENGTH + 1) }, 413, 'too_long'],
]) {
  test(`не вызывает модель: ${name}`, async () => {
    const response = await handleSummary(post(body), mustNotRun);
    assert.equal(response.status, status);
    assert.equal((await response.json()).error.code, code);
  });
}

test('битый JSON: понятная ошибка', async () => {
  const request = new Request('http://localhost/api/summary', { method: 'POST', body: '{' });
  assert.equal((await handleSummary(request, mustNotRun)).status, 400);
});

test('ошибки модели не раскрывают подробностей', async (t) => {
  t.mock.method(console, 'error', () => {});
  const known = await handleSummary(post({ text: 'а' }), () => {
    throw new AppError('timeout', new Error('секрет'));
  });
  assert.equal(known.status, 504);
  const unknown = await handleSummary(post({ text: 'а' }), () => {
    throw new Error('секрет');
  });
  assert.equal(unknown.status, 500);
  assert.doesNotMatch(await unknown.text(), /секрет/);
});
