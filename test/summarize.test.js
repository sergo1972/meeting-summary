// Поднимаем подставной API модели, чтобы проверить настоящий вызов SDK без ключа и денег
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { after, before, beforeEach, test } from 'node:test';

const TEXT = 'Аня подготовит макет. Выпускаем в пятницу.';
const RESULT = {
  summary: 'Выпускают в пятницу.',
  tasks: [
    { title: 'Подготовить макет', assignee: 'Аня', deadline: null, quote: 'Аня подготовит макет' },
    { title: 'Выпустить', assignee: null, deadline: null, quote: 'выдуманная цитата' },
  ],
};

let reply;
let lastBody;
let lastKey;
let summarize;
const api = createServer(async (req, res) => {
  let body = '';
  for await (const chunk of req) body += chunk;
  lastBody = JSON.parse(body);
  lastKey = req.headers.authorization;
  const next = typeof reply === 'function' ? reply() : reply;
  if (!next) return; // модель зависла
  const { status, body: answerBody } = next;
  res.writeHead(status, { 'content-type': 'application/json', 'x-should-retry': 'false' });
  res.end(JSON.stringify(answerBody));
});

const answer = (content, finish_reason = 'stop') => ({
  status: 200,
  body: {
    id: 'chat_1', object: 'chat.completion', created: 1, model: 'test',
    choices: [{ index: 0, finish_reason, message: { role: 'assistant', content } }],
  },
});

before(async () => {
  await new Promise((resolve) => api.listen(0, resolve));
  const url = `http://127.0.0.1:${api.address().port}`;
  process.env.OPENAI_BASE_URL = url;
  process.env.DEEPSEEK_BASE_URL = url;
  process.env.GEMINI_BASE_URL = url;
  delete process.env.MODEL;
  ({ summarize } = await import('../lib/summarize.js'));
});
after(() => {
  api.closeAllConnections();
  api.close();
});
beforeEach(() => {
  process.env.OPENAI_API_KEY = 'openai-test';
  delete process.env.DEEPSEEK_API_KEY;
  delete process.env.GEMINI_API_KEY;
  reply = answer(JSON.stringify(RESULT));
});

function useDeepSeek() {
  delete process.env.OPENAI_API_KEY;
  process.env.DEEPSEEK_API_KEY = 'deepseek-test';
}

test('OpenAI: отправляет текст со схемой и разбирает ответ', async () => {
  const result = await summarize(TEXT);
  assert.ok(lastBody.messages[1].content.includes(TEXT));
  assert.equal(lastBody.response_format.type, 'json_schema');
  assert.equal(result.summary, RESULT.summary);
  assert.equal(result.tasks[0].assignee, 'Аня');
});

test('DeepSeek: просит JSON и показывает его форму в промпте', async () => {
  useDeepSeek();
  const result = await summarize(TEXT);
  assert.equal(lastKey, 'Bearer deepseek-test');
  assert.equal(lastBody.response_format.type, 'json_object');
  assert.match(lastBody.messages[0].content, /JSON/);
  assert.equal(result.tasks[0].assignee, 'Аня');
});

test('Gemini: отправляет свой ключ, модель и схему', async () => {
  delete process.env.OPENAI_API_KEY;
  process.env.GEMINI_API_KEY = 'gemini-test';
  const result = await summarize(TEXT);
  assert.equal(lastKey, 'Bearer gemini-test');
  assert.equal(lastBody.model, 'gemini-3.5-flash-lite');
  assert.equal(lastBody.response_format.type, 'json_schema');
  assert.equal(result.tasks[0].assignee, 'Аня');
});

function useGemini() {
  delete process.env.OPENAI_API_KEY;
  process.env.GEMINI_API_KEY = 'gemini-test';
}

for (const status of [503, 429]) {
  test(`Gemini: после ошибки ${status} пробует другую модель`, async () => {
    useGemini();
    const models = [];
    reply = () => {
      models.push(lastBody.model);
      return models.length < 3 ? apiError(status, 'X') : answer(JSON.stringify(RESULT));
    };
    const result = await summarize(TEXT);
    assert.deepEqual(models, ['gemini-3.5-flash-lite', 'gemini-3.1-flash-lite', 'gemini-3.5-flash-lite']);
    assert.equal(result.summary, RESULT.summary);
  });
}

test('Gemini: если первый запрос завис, отвечает второй', async () => {
  useGemini();
  let calls = 0;
  reply = () => (++calls === 1 ? null : answer(JSON.stringify(RESULT)));
  const result = await summarize(TEXT);
  assert.equal(calls, 2);
  assert.equal(result.summary, RESULT.summary);
});

test('Gemini: если упали все попытки, сообщает о лимите', async () => {
  useGemini();
  reply = apiError(429, 'X');
  await assert.rejects(summarize(TEXT), { code: 'busy' });
});

test('без ключа сообщает, что сервис не настроен', async () => {
  delete process.env.OPENAI_API_KEY;
  await assert.rejects(summarize(TEXT), { code: 'not_configured' });
});

test('убирает цитату, которой нет в тексте', async () => {
  const { tasks } = await summarize(TEXT);
  assert.equal(tasks[0].quote, 'Аня подготовит макет');
  assert.equal(tasks[1].quote, null);
});

const apiError = (status, code) => ({ status, body: { error: { code, message: 'x' } } });
for (const [name, getReply, code] of [
  ['неверный ключ', () => apiError(401, 'invalid_api_key'), 'not_configured'],
  ['неверный ключ Gemini', () => ({ status: 400, body: [{ error: { code: 400, message: 'Please pass a valid API key' } }] }), 'not_configured'],
  ['лимит запросов', () => apiError(429, 'rate_limit_exceeded'), 'busy'],
  ['нет денег у OpenAI', () => apiError(429, 'insufficient_quota'), 'no_balance'],
  ['нет денег у DeepSeek', () => apiError(402, 'invalid_request_error'), 'no_balance'],
  ['API перегружен', () => apiError(503, 'overloaded'), 'unavailable'],
  ['обрезанный JSON', () => answer('{"summary": "Вып', 'length'), 'bad_answer'],
  ['пустой ответ', () => answer('   '), 'bad_answer'],
  ['JSON без нужных полей', () => answer('{"summary": "Итог"}'), 'bad_answer'],
  ['отказ модели', () => answer(null), 'bad_answer'],
]) {
  test(`ошибка: ${name}`, async () => {
    reply = getReply();
    await assert.rejects(summarize(TEXT), { code });
  });
}
