const MAX_LENGTH = 100_000; // то же ограничение проверяет сервер
const SLOW_AFTER_MS = 10_000; // когда предупредить, что ответ задерживается

const SAMPLE = `Аня: Давайте решим по релизу. Предлагаю выпустить первую версию в пятницу.
Борис: Согласен, в пятницу успеваем. Но форма заявки иногда теряет телефон, я её проверю.
Аня: Хорошо. Я подготовлю макет главной страницы к среде, чтобы ты успел сверстать.
Борис: А тёмную тему делаем?
Аня: Нет, отложим, сейчас не до неё.
Марина: Ещё надо предупредить клиентов о новой версии. Кто напишет письмо, пока непонятно, решим завтра.
Аня: Договорились. Тогда всё.`;

const $ = (id) => document.getElementById(id);
const form = $('form');
const input = $('text');
const result = $('result');

let lastResult = null;
let slowTimer;

form.addEventListener('submit', (event) => {
  event.preventDefault();
  getSummary();
});
$('retry').addEventListener('click', getSummary);
$('copy').addEventListener('click', copyResult);
$('sample').addEventListener('click', () => {
  input.value = SAMPLE;
  onInput();
  input.focus();
});
input.addEventListener('input', onInput);
onInput(); // браузер мог восстановить текст после перезагрузки

async function getSummary() {
  if (result.dataset.state === 'loading') return;

  // Пустой и слишком длинный текст на сервер не отправляем
  const problem = validate(input.value);
  showFieldError(problem);
  if (problem) {
    // Старая ошибка сервера к этому тексту уже не относится
    if (result.dataset.state === 'error') setState('empty');
    return input.focus();
  }

  setLoading(true);
  try {
    lastResult = await requestSummary(input.value);
    renderResult(lastResult);
    setState('done');
  } catch (error) {
    $('error-message').textContent = error.message;
    setState('error');
  } finally {
    setLoading(false);
  }
}

function validate(text) {
  if (!text.trim()) return 'Вставьте текст встречи, чтобы получить итоги.';
  if (text.trim().length > MAX_LENGTH) {
    return `Текст длиннее ${format(MAX_LENGTH)} знаков. Разделите его на части.`;
  }
  return '';
}

async function requestSummary(text) {
  let response;
  try {
    response = await fetch('/api/summary', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ text }),
    });
  } catch {
    throw new Error('Нет связи с сервером. Проверьте интернет и повторите.');
  }

  // Прокси или хостинг могут ответить не JSON, поэтому ошибку разбора не показываем
  const data = await response.json().catch(() => null);
  if (!response.ok || !data) {
    throw new Error(data?.error?.message ?? 'Сервер не ответил как надо. Повторите запрос.');
  }
  return data;
}

function renderResult({ summary, tasks }) {
  // Только textContent: ответ модели не должен попасть на страницу как HTML
  $('summary').textContent = summary;
  $('task-count').textContent = tasks.length || '';
  $('no-tasks').hidden = tasks.length > 0;
  $('tasks').hidden = tasks.length === 0;
  $('tasks').replaceChildren(...tasks.map(renderTask));
}

function renderTask(task) {
  const item = $('task-template').content.firstElementChild.cloneNode(true);
  item.querySelector('.task-title').textContent = task.title;
  fillDetail(item.querySelector('.assignee'), task.assignee);
  fillDetail(item.querySelector('.deadline'), task.deadline);

  const button = item.querySelector('.show-quote');
  button.hidden = !task.quote;
  button.addEventListener('click', () => showQuote(task.quote, button));
  return item;
}

function fillDetail(element, value) {
  element.hidden = !value;
  element.querySelector('dd').textContent = value ?? '';
}

/** Выделяет в тексте встречи фразу, из которой модель взяла задачу. */
function showQuote(quote, button) {
  const start = input.value.indexOf(quote);
  if (start === -1) {
    flash(button, 'Текст уже изменили');
    return;
  }
  // Браузер прокручивает поле к курсору, если сфокусировать его заново
  input.blur();
  input.setSelectionRange(start, start);
  input.focus();
  input.setSelectionRange(start, start + quote.length);
  input.scrollIntoView({ block: 'nearest' });
}

async function copyResult() {
  const { summary, tasks } = lastResult;
  const lines = tasks.map(({ title, assignee, deadline }) => {
    const details = [assignee, deadline].filter(Boolean).join(', ');
    return details ? `- ${title} (${details})` : `- ${title}`;
  });
  const text = ['Резюме', summary, '', 'Задачи', ...(lines.length ? lines : ['Не обсуждали'])].join('\n');
  try {
    await navigator.clipboard.writeText(text);
    flash($('copy'), 'Скопировано');
  } catch {
    flash($('copy'), 'Браузер не дал скопировать');
  }
}

function flash(button, message) {
  button.dataset.label ??= button.textContent;
  button.textContent = message;
  clearTimeout(button.timer);
  button.timer = setTimeout(() => (button.textContent = button.dataset.label), 2000);
}

function setLoading(isLoading) {
  clearTimeout(slowTimer);
  if (isLoading) {
    setState('loading');
    $('loading-text').textContent = 'Читаем текст встречи…';
    slowTimer = setTimeout(() => {
      $('loading-text').textContent = 'Модель отвечает дольше обычного. Подождите ещё немного, до минуты.';
    }, SLOW_AFTER_MS);
    // На телефоне итоги ниже текста, поэтому показываем их сразу
    result.scrollIntoView({ block: 'nearest' });
  }
  input.readOnly = isLoading;
  $('sample').disabled = isLoading;
  $('submit').disabled = isLoading;
  $('submit').textContent = isLoading ? 'Готовим…' : 'Получить итоги';
}

function setState(state) {
  result.dataset.state = state;
}

function onInput() {
  showFieldError('');
  const { length } = input.value.trim();
  $('count').textContent = length ? `${format(length)} зн.` : '';
}

function showFieldError(message) {
  $('text-error').textContent = message;
  input.setAttribute('aria-invalid', Boolean(message));
}

function format(number) {
  return number.toLocaleString('ru-RU');
}
