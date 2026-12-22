// A fresh text on the home page with the words studied lately, and an optional translation of it.
// Gemini writes the text with a free key: the user's own or one shared by a friend. Without a key it can come from ChatGPT by copy and paste.
const STORY_MIN = 4, STORY_MAX = 20;
// shortcut: the text and the draft live in this browser only, move them to the cloud if people switch devices in the middle
const stored = (name) => { try { return JSON.parse(localStorage.getItem(name + '-' + db.name)) || {}; } catch { return {}; } };
const store = (name, data) => localStorage.setItem(name + '-' + db.name, JSON.stringify(data));
const loadTest = () => stored('test'), saveTest = (data) => store('test', data);
// One vulgar word would make Gemini refuse the whole text
const recentCards = () => inSet().filter((c) => c.log?.some((d) => d > dayNumber() - 7) && !EXPLICIT.test(c.word)).sort((a, b) => Math.max(...b.log) - Math.max(...a.log)).slice(0, STORY_MAX);

let writing = false, storyError = '';
// Writes a new text once there are studied words that the last one did not have
async function refreshStory(force) {
  const words = recentCards(), old = stored('story'), name = db.name;
  if (writing || !geminiKey() || words.length < STORY_MIN) return;
  if (!force && (storyError || (old.text && words.every((c) => old.words.includes(c.id))))) return;
  writing = true;
  storyError = '';
  try {
    const text = await gemini(storyPrompt(words));
    if (db.name === name) store('story', { text, words: words.map((c) => c.id) });
  } catch (e) { storyError = e.message; }
  writing = false;
  document.getElementById('story')?.replaceWith(storyCard());
}

function storyCard() {
  const words = recentCards(), story = stored('story');
  if (!story.text && words.length < STORY_MIN) return null;
  refreshStory();
  const body = !geminiKey() ? [
    h('p', {}, t`Подключи бесплатный Gemini, и после каждого занятия здесь будет ждать новый текст с твоими словами.`),
    h('div', { className: 'row' },
      h('a', { className: 'button', href: 'https://aistudio.google.com/apikey', target: '_blank', rel: 'noreferrer' }, t`1. Получить ключ`),
      h('button', { className: 'primary', onclick: setGemini }, t`2. Вставить ключ`),
      h('a', { href: '#/test' }, t`Взять текст из ChatGPT`)),
  ] : [
    writing && h('p', { className: 'muted', role: 'status' }, t`Пишу новый текст с твоими словами…`),
    storyError && h('p', { className: 'error', role: 'status' }, storyError),
    story.text && h('div', { className: 'story', lang: 'en' }, marked(story.text, wordsOf(story))),
    h('div', { className: 'row' },
      story.text && h('button', { className: 'primary', onclick: async () => {
        const test = loadTest();
        if (test.answer && test.text !== story.text && !await ask(t`Начать новый перевод? Прошлый пропадёт.`, t`Начать новый`)) return;
        if (test.text !== story.text) saveTest({ ...story, answer: '' });
        location.hash = '#/test';
      } }, t`Перевести текст`),
      !writing && h('button', { className: 'link', onclick: () => { refreshStory(true); document.getElementById('story').replaceWith(storyCard()); } }, t`Другой текст`),
      h('button', { className: 'link', onclick: setGemini }, t`Ключ Gemini`)),
  ];
  return h('section', { id: 'story', className: 'daily' }, h('h2', {}, t`Текст с твоими словами`), body);
}

const geminiKey = () => localStorage.getItem('gemini') || sharedKey.gemini;
function setGemini() {
  const key = h('input', { type: 'password', autocomplete: 'off', value: localStorage.getItem('gemini') || '' });
  const friends = h('textarea', { rows: 2, value: sharedKey.friends.join('\n'), placeholder: 'friend@gmail.com' });
  dialog.onpaste = null;
  dialog.replaceChildren(h('form', { className: 'stack', onsubmit: async (e) => {
    e.preventDefault();
    localStorage.setItem('gemini', key.value.trim());
    dialog.close();
    storyError = '';
    if (cloud) await shareKey(key.value.trim(), friends.value.toLowerCase().split(/[\s,;]+/).filter((f) => f.includes('@')));
    route();
  } },
    h('h2', {}, t`Ключ Gemini`),
    h('p', {}, t`Бесплатный ключ берётся на `, h('a', { href: 'https://aistudio.google.com/apikey', target: '_blank', rel: 'noreferrer' }, 'aistudio.google.com/apikey'), '.'),
    h('label', { className: 'field wide' }, t`Ключ`, key),
    cloud ? h('label', { className: 'field wide' }, t`Почта друзей, которым можно пользоваться твоим ключом`, friends)
      : h('p', { className: 'muted small' }, t`Войди через Google, чтобы ключ работал на всех твоих устройствах и у друзей.`),
    h('p', { className: 'muted small' }, t`Google может читать запросы бесплатного тарифа, поэтому не пиши в переводе личное.`),
    h('div', { className: 'row' }, h('button', { className: 'primary' }, t`Сохранить`), h('button', { type: 'button', onclick: () => dialog.close() }, t`Отмена`))));
  dialog.showModal();
}
async function gemini(prompt) {
  let r;
  try {
    r = await fetch('https://generativelanguage.googleapis.com/v1beta/models/gemini-3.5-flash-lite:generateContent', {
      method: 'POST', headers: { 'Content-Type': 'application/json', 'x-goog-api-key': geminiKey() },
      body: JSON.stringify({ contents: [{ parts: [{ text: prompt }] }] }),
    });
  } catch { throw new Error(t`Нет связи с Gemini. Проверь интернет.`); }
  if ([400, 401, 403].includes(r.status)) throw new Error(t`Gemini не принял ключ. Нажми «Ключ Gemini» и вставь его ещё раз.`);
  if (r.status === 429) throw new Error(t`Бесплатный лимит Gemini пока закончился. Попробуй позже.`);
  const text = r.ok && (await r.json()).candidates?.[0]?.content?.parts?.map((p) => p.text || '').join('').trim();
  if (!text) throw new Error(t`Gemini не ответил. Попробуй ещё раз.`);
  return text;
}
// A button that waits for Gemini and shows its error next to itself
function geminiButton(label, className, prompt, done) {
  const note = h('p', { className: 'error', role: 'status' });
  const button = h('button', { className, onclick: async () => {
    button.disabled = true;
    note.textContent = '';
    button.textContent = t`Gemini думает…`;
    try {
      const text = await gemini(prompt());
      if (button.isConnected) done(text);
    } catch (e) { note.textContent = e.message; }
    button.disabled = false;
    button.textContent = label;
  } }, label);
  return [button, note];
}
const storyPrompt = (words) => `Write one coherent, interesting story in English, about ${Math.max(150, words.length * 15)} words long, level B1-B2. Use every one of these words at least once: ${words.map((c) => c.word).join(', ')}. Reply with the story only, in plain text: no title, no translation, no word list. Wrap every used word from the list in *asterisks*, in the form it has in the text. No other markdown.`;
const checkPrompt = (test, words) => `Ты преподаватель английского. Проверь мой перевод с английского на русский: поставь оценку от 1 до 10, покажи ошибки по предложениям и объясни их просто. Отдельно проверь слова: ${words.map((c) => c.word).join(', ')}. Пиши обычным текстом, без markdown. ${uiLang === 'en' ? 'Объясняй по-английски.' : ''}\n\nТекст:\n${test.text.replace(/\*/g, '')}\n\nМой перевод:\n${test.answer}`;

const copyFor = async (text) => {
  try { await navigator.clipboard.writeText(text); toast(t`Запрос скопирован. Вставь его в ChatGPT.`); } catch { ask(t`Скопируй запрос`, t`Готово`, text); }
};
const chatLink = (label, text) => h('a', { className: 'button', href: 'https://chatgpt.com/', target: '_blank', rel: 'noreferrer', onclick: () => copyFor(text()) }, label);

function testView() {
  const test = loadTest();
  if (test.text) return test.checking ? testResult(test) : testWriting(test);
  const words = recentCards();
  if (words.length < STORY_MIN) {
    return show(h('div', { className: 'stack' }, h('h1', {}, t`Перевод текста`),
      h('p', {}, t`Сначала позанимайся хотя бы с ${STORY_MIN} словами. Сейчас: ${words.length}.`), h('a', { className: 'button primary big', href: '#/study' }, t`Учить слова`)));
  }
  const start = (text) => { saveTest({ text, words: words.map((c) => c.id), answer: '', checking: false }); testView(); };
  const lines = words.filter((c) => c.example).map((c) => c.example);
  const story = h('textarea', { rows: 6, lang: 'en', 'aria-label': t`Текст от ChatGPT` });
  show(h('div', { className: 'stack' }, h('h1', {}, t`Перевод текста`),
    h('p', {}, t`Твои недавние слова: `, h('b', { lang: 'en' }, words.map((c) => c.word).join(', '))),
    geminiKey() && geminiButton(t`Написать историю с Gemini`, 'primary big', () => storyPrompt(words), start),
    h('div', { className: 'row' },
      lines.length >= STORY_MIN && h('button', { className: geminiKey() ? '' : 'primary big', onclick: () => start(lines.join('\n')) }, t`Перевести мои примеры`),
      h('button', { className: 'link', onclick: setGemini }, t`Ключ Gemini`)),
    h('h2', {}, t`Или связная история от ChatGPT`),
    h('p', {}, t`Кнопка скопирует запрос и откроет ChatGPT. Вставь туда запрос, а готовую историю принеси сюда.`),
    chatLink(t`Попросить историю`, () => storyPrompt(words)),
    h('label', { className: 'field wide' }, t`Текст от ChatGPT`, story),
    h('button', { onclick: () => { if (!story.value.trim()) return story.focus(); start(story.value.trim()); } }, t`Начать перевод`)));
}

const wordsOf = (test) => test.words.map((id) => cards.get(id)).filter(Boolean);

// Underlines every studied word: Gemini puts them in asterisks, in other texts they are found by their form
function marked(text, words) {
  if (/\*[^*\n]+\*/.test(text)) return text.split(/\*+([^*\n]+)\*+/).map((part, i) => (i % 2 ? h('mark', {}, part) : part));
  const forms = [...new Set(words.flatMap((c) => [c.form, c.word]).filter(Boolean))].sort((a, b) => b.length - a.length).map((w) => w.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'));
  if (!forms.length) return [text];
  return text.split(new RegExp(`(?<![a-z])((?:${forms.join('|')})(?:s|es|ed|d|ing)?)(?![a-z])`, 'i')).map((part, i) => (i % 2 ? h('mark', {}, part) : part));
}

function testWriting(test) {
  const answer = h('textarea', { rows: 12, value: test.answer, oninput: () => saveTest({ ...test, answer: answer.value }) });
  show(h('div', { className: 'stack' }, h('h1', {}, t`Переведи текст`),
    h('div', { className: 'test' },
      h('div', { className: 'text', lang: 'en' }, marked(test.text, wordsOf(test))),
      h('label', { className: 'field' }, t`Твой перевод`, answer)),
    h('div', { className: 'row' },
      h('button', { className: 'primary big', onclick: () => {
        if (!answer.value.trim()) return answer.focus();
        saveTest({ ...test, answer: answer.value, checking: true });
        testView();
        scrollTo(0, 0);
      } }, t`Проверить перевод`),
      h('button', { className: 'link', onclick: async () => {
        if (!await ask(t`Выбрать другой текст? Этот перевод пропадёт.`, t`Выбрать другой`)) return;
        saveTest({});
        testView();
      } }, t`Другой текст`))));
}

function testResult(test) {
  const words = wordsOf(test);
  const finish = () => { saveTest({}); toast(t`Перевод закончен. Новый текст появится после следующего занятия.`); location.hash = ''; };
  const examples = new Map(words.filter((c) => c.exampleTr).map((c) => [c.example, c.exampleTr]));
  const lines = test.text.split('\n').filter(Boolean);
  show(h('div', { className: 'stack' }, h('h1', {}, t`Сравни перевод`),
    h('div', { className: 'test' },
      h('div', { className: 'text' }, lines.map((l) => h('p', {}, h('span', { lang: 'en' }, marked(l, words)), examples.has(l) && h('span', { className: 'muted' }, h('br'), examples.get(l))))),
      h('div', { className: 'text' }, test.answer)),
    h('h2', {}, t`Слова из текста`),
    h('ul', { className: 'examples' }, words.map((c) => h('li', {}, h('b', { lang: 'en' }, c.word), ': ', c.translation || c.definition || ''))),
    geminiKey() ? geminiButton(t`Проверить с Gemini`, 'primary big', () => checkPrompt(test, words), (review) => { saveTest({ ...test, review }); testView(); })
      : h('p', {}, t`Хочешь подробный разбор ошибок? Кнопка скопирует текст и перевод для ChatGPT.`),
    test.review && h('div', { className: 'text wide' }, test.review),
    h('div', { className: 'row' },
      chatLink(t`Разобрать ошибки в ChatGPT`, () => checkPrompt(test, words)),
      h('button', { onclick: () => { saveTest({ ...test, checking: false, review: '' }); testView(); } }, t`Исправить перевод`),
      h('button', { className: 'primary', onclick: finish }, t`Закончить перевод`))));
}
