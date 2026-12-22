const app = document.getElementById('app');
const dialog = document.getElementById('dialog');
const NEW_PER_SESSION = 10;
const DONE = 4; // raise this when enrichment starts adding new fields, so older cards get filled in too

// ---------- Storage (IndexedDB, because frames and audio do not fit in localStorage) ----------
// shortcut: all cards are kept in memory, switch to database queries past a couple of thousand
const cards = new Map();
let db;

const request = (r) => new Promise((ok, fail) => { r.onsuccess = () => ok(r.result); r.onerror = () => fail(r.error); });

async function openDb() {
  const r = indexedDB.open(localStorage.getItem('db') || 'flashcards', 1);
  r.onupgradeneeded = () => r.result.createObjectStore('cards', { keyPath: 'id' });
  db = await request(r);
  for (const c of await request(db.transaction('cards').objectStore('cards').getAll())) if (!c.deleted) cards.set(c.id, c);
}

function write(action) {
  return new Promise((ok, fail) => {
    const tx = db.transaction('cards', 'readwrite');
    action(tx.objectStore('cards'));
    tx.oncomplete = ok;
    tx.onabort = tx.onerror = () => fail(new Error(t`Не удалось сохранить: в браузере закончилось место.`));
  });
}
async function save(...list) {
  list.forEach((c) => { c.updated = Date.now(); c.dirty = true; });
  await write((store) => list.forEach((c) => store.put(c)));
  list.forEach((c) => cards.set(c.id, c));
  pushSoon();
}
async function remove(...list) {
  // The deletion mark makes the word disappear on other devices too.
  await write((store) => list.forEach((c) => store.put({ id: c.id, deleted: true, dirty: true, updated: Date.now() })));
  list.forEach((c) => cards.delete(c.id));
  pushSoon();
}

// ---------- Helpers ----------
function h(tag, props = {}, ...children) {
  const el = Object.assign(document.createElement(tag), props);
  for (const [k, v] of Object.entries(props)) if (k.startsWith('aria-')) el.setAttribute(k, v);
  el.append(...children.flat().filter((c) => c != null && c !== false && c !== ''));
  return el;
}
function icon(name) {
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  svg.setAttribute('class', 'icon');
  svg.setAttribute('aria-hidden', 'true');
  svg.append(document.createElementNS('http://www.w3.org/2000/svg', 'use'));
  svg.firstChild.setAttribute('href', '#i-' + name);
  return svg;
}
let toastTimer;
function toast(text) {
  const el = document.getElementById('toast');
  el.textContent = text;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { el.textContent = ''; }, 5000);
}
addEventListener('unhandledrejection', (e) => toast(e.reason?.message || t`Что-то сломалось. Обнови страницу.`));

// Replaces prompt and confirm. With value it asks for text, without it asks to confirm. Cancel gives null.
function ask(title, action, value) {
  return new Promise((done) => {
    const field = value === undefined ? null : h('input', { value, 'aria-label': title });
    let answer = null;
    dialog.onpaste = null;
    dialog.replaceChildren(h('form', { className: 'stack', onsubmit: (e) => { e.preventDefault(); answer = field ? field.value.trim() : true; dialog.close(); } },
      h('p', {}, title), field,
      h('div', { className: 'row' }, h('button', { className: 'primary' }, action), h('button', { type: 'button', onclick: () => dialog.close() }, t`Отмена`))));
    const closed = () => {
      if (dialog.open) return; // late event from the previous dialog
      dialog.removeEventListener('close', closed);
      done(answer);
    };
    dialog.addEventListener('close', closed);
    dialog.showModal();
  });
}

function plural(n, one, few, many) {
  if (uiLang === 'en') return `${n} ${n === 1 ? one : many}`;
  const d = n % 10, dd = n % 100;
  return `${n} ${d === 1 && dd !== 11 ? one : d >= 2 && d <= 4 && (dd < 12 || dd > 14) ? few : many}`;
}
const wordsCount = (n) => plural(n, t`слово`, t`слова`, t`слов`);
const daysCount = (n) => plural(n, t`день`, t`дня`, t`дней`);
// A word lives in its own set (set) and can also belong to custom ones (sets)
const inSet = (set) => [...cards.values()].filter((c) => !set || c.set === set || c.sets?.includes(set));
const setNames = () => [...new Set(inSet().flatMap((c) => [c.set, ...(c.sets || [])]))].sort((a, b) => a.localeCompare(b, 'ru'));
const pic = (c) => c?.image || c?.frames?.[0] || '';
const isDue = (c) => !c.due || c.due <= Date.now();
const shuffle = (list) => list.map((v) => [Math.random(), v]).sort((a, b) => a[0] - b[0]).map((p) => p[1]);
const link = (...parts) => '#/' + parts.map(encodeURIComponent).join('/');

function sessionCards(set) {
  const due = inSet(set).filter(isDue);
  return shuffle([...due.filter((c) => c.due), ...due.filter((c) => !c.due).slice(0, NEW_PER_SESSION)]);
}

// Splits an example around the word: [before, word, after]
function splitExample(text, card) {
  for (const w of [card.form, card.word].filter(Boolean)) {
    const m = text.match(new RegExp(`(?<![a-z])${w.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?![a-z])`, 'i'));
    if (m) return [text.slice(0, m.index), m[0], text.slice(m.index + m[0].length)];
  }
  return null;
}
function meaning(card) {
  if (lang !== 'en' || !card.definition) return card.translation || '';
  const p = splitExample(card.definition, card);
  return p ? p[0] + '___' + p[2] : card.definition;
}
function highlighted(text, card) {
  const p = splitExample(text, card);
  return p ? [p[0], h('mark', {}, p[1]), p[2]] : [text];
}

// ---------- Pronunciation ----------
const player = new Audio();
// 'en' shows the English definition, 'ru' shows the translation
let lang = localStorage.getItem('lang') === 'en' ? 'en' : 'ru';
let accent = localStorage.getItem('accent') === 'us' ? 'us' : 'uk';

function speak(text, acc = accent) {
  const lang = acc === 'uk' ? 'en-GB' : 'en-US';
  const voices = speechSynthesis.getVoices().filter((v) => v.lang.replace('_', '-') === lang);
  const u = new SpeechSynthesisUtterance(text);
  u.lang = lang;
  u.voice = voices.find((v) => /natural/i.test(v.name)) || voices.find((v) => /google/i.test(v.name)) || voices[0] || null;
  u.rate = 0.9;
  speechSynthesis.cancel();
  speechSynthesis.speak(u);
}
function playUrl(url, fallback) {
  speechSynthesis.cancel();
  player.src = url;
  player.play().catch((e) => { if (e.name !== 'AbortError') fallback?.(); });
}
// If no accent was asked for, a real voice matters more: use any native recording before synthesis
function playWord(card, acc) {
  player.pause();
  const own = (a) => (a === 'uk' ? card.audioUk : card.audioUs);
  const url = acc ? own(acc) : own(accent) || card.audioUk || card.audioUs || card.audioAny;
  if (url) playUrl(url, () => speak(card.word, acc));
  else speak(card.word, acc);
}
function soundButtons(card) {
  const one = (acc, label, ipa) => h('button', {
    title: (acc === 'uk' ? card.audioUk : card.audioUs) ? t`Голос носителя` : t`Записи нет, читает компьютер`,
    onclick: () => { accent = acc; localStorage.setItem('accent', acc); playWord(card, acc); },
  }, icon('sound'), label, ipa ? ` ${ipa}` : '', !(acc === 'uk' ? card.audioUk : card.audioUs) && h('small', { className: 'muted' }, t`синтез`));
  return [
    one('uk', t`Британское`, card.ipaUk),
    one('us', t`Американское`, card.ipaUs),
    !card.audioUk && !card.audioUs && card.audioAny && h('button', { onclick: () => playUrl(card.audioAny) }, icon('sound'), t`Живой голос`),
    card.clip && h('button', { onclick: () => playUrl(card.clip) }, icon('scene'), t`Реплика`),
  ];
}

// ---------- Free dictionaries ----------
class Limit extends Error {}

async function getJson(url, tries = 3) {
  let r;
  try { r = await fetch(url); } catch { throw new Limit(t`Нет связи со словарём. Проверь интернет и нажми «Дополнить» ещё раз.`); }
  if (r.status === 404) return null;
  if (r.status === 429 && tries > 1) {
    await new Promise((ok) => setTimeout(ok, 6000));
    return getJson(url, tries - 1);
  }
  if (!r.ok) throw new Limit(t`Словарь просит подождать. Нажми «Дополнить» через несколько минут.`);
  return r.json();
}

async function addDictionary(card) {
  const found = await getJson('https://api.dictionaryapi.dev/api/v2/entries/en/' + encodeURIComponent(card.word));
  if (!found) return;
  const sounds = found.flatMap((e) => e.phonetics || []);
  const https = (u) => (u || '').replace(/^\/\//, 'https://');
  const uk = sounds.find((p) => /-uk\./.test(p.audio)), us = sounds.find((p) => /-us\./.test(p.audio));
  const ipa = found.find((e) => e.phonetic)?.phonetic || sounds.find((p) => p.text)?.text || '';
  card.audioUk ||= https(uk?.audio);
  card.audioUs ||= https(us?.audio);
  card.ipaUk ||= uk?.text || ipa;
  card.ipaUs ||= us?.text || ipa;

  const meanings = found.flatMap((e) => e.meanings || []);
  const kinds = [...new Set(meanings.map((m) => m.partOfSpeech).filter(Boolean))];
  // Version 3 often guessed the wrong part of speech. Cards from Language Reactor bring their own.
  if (card.done === 3 && !card.scene && !card.form && mainPos(meanings) !== card.pos) {
    card.pos = '';
    if (meanings.some((m) => m.definitions?.some((d) => d.definition === card.definition))) card.definition = '';
  }
  if (!kinds.includes(card.pos)) card.pos = mainPos(meanings) || card.pos;
  card.alsoPos = kinds.filter((k) => k !== card.pos);
  const same = meanings.filter((m) => m.partOfSpeech === card.pos);
  const defs = (same.length ? same : meanings).flatMap((m) => m.definitions || []);
  card.definition ||= (card.example ? defs[0] : defs.find((d) => d.example) || defs[0])?.definition || '';
  const examples = defs.map((d) => d.example).filter(Boolean);
  card.example ||= examples.shift() || '';
  card.more = examples.filter((e) => e !== card.example).slice(0, 2);
}

async function addTranslation(card) {
  if (card.translation) return;
  const j = await getJson('https://api.mymemory.translated.net/get?' + new URLSearchParams({ q: card.word, langpair: 'en|ru' }));
  if (j?.quotaFinished || Number(j?.responseStatus) !== 200) throw new Limit(t`На сегодня бесплатные переводы закончились. Завтра нажми «Дополнить» ещё раз.`);
  const machine = j.matches?.find((m) => m.id === 0 || m['created-by'] === 'MT!');
  card.translation ||= (machine?.translation || j.responseData.translatedText || '').toLowerCase();
}

// Recordings are fetched for 16 words at once: Wiktionary has a strict request limit
async function addSounds(list) {
  const pages = {};
  let more = {};
  do {
    const j = await wiki('en.wiktionary.org', { titles: list.map((c) => c.word).join('|'), prop: 'images', imlimit: 'max', ...more });
    for (const p of Object.values(j?.query?.pages || {})) (pages[p.title] ||= []).push(...(p.images || []).map((i) => i.title));
    more = j?.continue;
  } while (more);
  const picked = list.map((card) => ({ card, sounds: pickSounds(pages[card.word] || []) }));
  const files = [...new Set(picked.flatMap((p) => Object.values(p.sounds)).filter(Boolean))];
  if (!files.length) return;
  const j = await wiki('en.wiktionary.org', { titles: files.join('|'), prop: 'videoinfo', viprop: 'url|derivatives' });
  const urls = {};
  for (const p of Object.values(j?.query?.pages || {})) {
    const info = p.videoinfo?.[0];
    urls[p.title.toLowerCase()] = info?.derivatives?.find((d) => d.type === 'audio/mpeg')?.src || info?.url;
  }
  const url = (f) => (f && urls[f.toLowerCase()]) || '';
  for (const { card, sounds } of picked) {
    card.audioUk ||= url(sounds.uk);
    card.audioUs ||= url(sounds.us);
    card.audioAny ||= url(sounds.any);
  }
}

// Word family and phrasal verbs
async function addFamily(card) {
  const word = card.word.toLowerCase();
  if (!/^[a-z]+$/.test(word)) return;
  const ask = (sp, max) => getJson('https://api.datamuse.com/words?' + new URLSearchParams({ sp, md: 'pf', max }));
  card.family = pickFamily(word, await ask(stem(word) + '*', 100) || []);
  if (card.pos === 'verb') card.phrasal = pickPhrasal(await ask(word + ' *', 300) || []);
}

const pexelsKey = () => localStorage.getItem('pexels') || '';
let photosOff = false; // the site's Pexels key is missing or not open to this account
const hasPexels = () => !!pexelsKey() || !!(KEYS_URL && cloud && !photosOff);
// null: Pexels is not available, look elsewhere
async function pexels(query, count, page = 1) {
  if (!hasPexels()) return null;
  if (!pexelsKey()) {
    let answer;
    try { answer = await askKeys({ photos: { query, per_page: count, page } }); } catch { throw new Limit(t`Нет связи с Pexels. Проверь интернет.`); }
    if (answer.error === 'limit') throw new Limit(t`Pexels просит подождать. Попробуй через час.`);
    photosOff = !answer.photos;
    return answer.photos || null;
  }
  let r;
  try { r = await fetch('https://api.pexels.com/v1/search?' + new URLSearchParams({ query, per_page: count, page, orientation: 'landscape' }), { headers: { Authorization: pexelsKey() } }); } catch { throw new Limit(t`Нет связи с Pexels. Проверь интернет.`); }
  if (r.status === 401) throw new Limit(t`Pexels не принял ключ. Нажми «Фото Pexels» внизу главной и вставь его ещё раз.`);
  if (!r.ok) throw new Limit(t`Pexels просит подождать. Попробуй через час.`);
  return (await r.json()).photos.map((p) => p.src.large);
}

const wiki = (site, params) => getJson(`https://${site}/w/api.php?` + new URLSearchParams({ action: 'query', format: 'json', origin: '*', ...params }));

// The Wikipedia article about a thing. Articles about albums, films and people with the same name would only confuse.
async function article(title) {
  if (!title) return null;
  const j = await wiki('en.wikipedia.org', { titles: title, redirects: 1, prop: 'pageimages|description|pageprops', ppprop: 'wikibase_item|disambiguation', piprop: 'thumbnail', pithumbsize: 500 });
  const page = Object.values(j?.query?.pages || {})[0];
  if (!page?.pageprops || 'disambiguation' in page.pageprops || /album|song|single|film|series|band|novel|game|company|surname|name|musician|singer|ship|village|town/i.test(page.description || '')) return null;
  const src = page.thumbnail?.source || '';
  return { id: page.pageprops.wikibase_item, src: EXPLICIT.test([page.title, page.description, decodeURIComponent(src)]) ? '' : src };
}

async function addImage(card) {
  if (card.image?.includes('upload.wikimedia.org') && EXPLICIT.test([card.word, decodeURIComponent(card.image)])) card.image = ''; // chosen before the filter existed
  if (card.gif) return;
  if (card.pos === 'verb' && giphyKey() && !card.image && !EXPLICIT.test([card.word, card.definition])) card.gif = (await giphy(photoQuery(card, card.word), 1))[0]?.id || '';
  if (card.gif || card.image || EXPLICIT.test([card.word, card.definition]) || (card.frames?.length && !hasPexels())) return; // a frame from the show fits better than a random article
  const photos = await pexels(photoQuery(card, card.word), 1);
  if (photos) return void (card.image ||= photos[0] || '');
  if (card.frames?.length) return;
  const page = await article(card.word) || await article(gist(card.definition));
  card.image ||= page?.src || '';
}

// GIPHY does not allow storing its addresses, so a card keeps only the GIF number and shows it in the official player
const giphyKey = () => localStorage.getItem('giphy') || '';
async function giphy(q, limit, offset = 0) {
  let r;
  try { r = await fetch('https://api.giphy.com/v1/gifs/search?' + new URLSearchParams({ api_key: giphyKey(), q: q.slice(0, 50), limit, offset, rating: 'pg', lang: 'en' })); } catch { throw new Limit(t`Нет связи с GIPHY. Проверь интернет.`); }
  if (r.status === 401 || r.status === 403) throw new Limit(t`GIPHY не принял ключ. Нажми «Гифки GIPHY» внизу главной и вставь его ещё раз.`);
  if (!r.ok) throw new Limit(t`GIPHY просит подождать. Попробуй через час.`);
  return (await r.json()).data.map((g) => ({ id: g.id, src: g.images.fixed_height_small.url }));
}
const gifPlayer = (id) => h('iframe', { className: 'gif', src: 'https://giphy.com/embed/' + encodeURIComponent(id), title: t`Гифка`, loading: 'lazy' });

const photoQuery = (card, query) => [...new Set([query, query === card.word && gist(card.definition)])].filter(Boolean).join(' ');

// Photos for the card editor, 20 or so per page. Photos tagged as showing the thing itself come first.
async function findPhotos(card, query, page) {
  const photos = await pexels(photoQuery(card, query), 24, page + 1);
  if (photos) return photos;
  const idea = query === card.word ? gist(card.definition) : '';
  const own = await article(query);
  const found = own || await article(idea);
  const word = own || !idea ? query : idea;
  const commons = async (search) => {
    const j = await wiki('commons.wikimedia.org', { generator: 'search', gsrnamespace: 6, gsrlimit: 15, gsroffset: page * 15, gsrsearch: search + ' filemime:image/jpeg', prop: 'imageinfo', iiprop: 'url', iiurlwidth: 500 });
    if (j?.error) throw new Error(t`Поиск фото сейчас перегружен. Попробуй через минуту или вставь картинку через Ctrl+V.`);
    return Object.values(j?.query?.pages || {}).sort((a, b) => a.index - b.index).filter((p) => !EXPLICIT.test(p.title)).map((p) => p.imageinfo?.[0]?.thumburl);
  };
  const lists = await Promise.all([found?.id ? commons('haswbstatement:P180=' + found.id) : [], commons(`intitle:"${word.replace(/"/g, '')}"`)]);
  return [...new Set([page ? '' : found?.src, ...lists.flat()])].filter(Boolean);
}

let enriching = '';
async function enrich(set) {
  if (enriching) return;
  enriching = set;
  const list = inSet(set).filter((c) => c.done !== DONE);
  const status = (t, bad) => {
    const el = document.getElementById('status');
    if (el && el.dataset.set === set) { el.textContent = t; el.className = bad ? 'error' : 'muted'; }
  };
  try {
    for (const [i, card] of list.entries()) {
      if (i % 16 === 0) await addSounds(list.slice(i, i + 16));
      status(t`Ищу произношение, примеры и родственные слова: ${i + 1} из ${list.length}`);
      try {
        await addTranslation(card);
        await addDictionary(card);
        await addFamily(card);
        await addImage(card);
        card.done = DONE;
      } finally {
        if (cards.has(card.id)) await save(card);
        document.getElementById('w-' + card.id)?.replaceWith(wordRow(card));
      }
      await new Promise((r) => setTimeout(r, 700)); // the dictionary allows 450 requests per 5 minutes
    }
    enriching = '';
    if (location.hash === link('set', set)) route();
  } catch (e) {
    enriching = '';
    if (location.hash === link('set', set)) route();
    status(e.message, true);
    if (!(e instanceof Limit)) throw e;
  }
}

// ---------- Screens ----------
function show(...nodes) { app.replaceChildren(...nodes.filter(Boolean)); }

function frame(card, en, ru, turned) {
  return h('div', { className: 'frame' + (turned ? ' turned' : '') },
    card.gif ? gifPlayer(card.gif) : pic(card) && h('img', { src: pic(card), alt: '', onerror() { this.remove(); } }),
    h('div', { className: 'subs' }, en && h('div', { className: 'en', lang: 'en' }, en), ru && h('div', { className: 'ru' }, ru)));
}
const thumb = (card) => (pic(card) ? h('img', { className: 'thumb', src: pic(card), alt: '', loading: 'lazy' }) : h('div', { className: 'thumb still' }, card?.gif && 'GIF'));

function homeView() {
  const sets = setNames();
  if (!sets.length) {
    return show(h('section', { className: 'hero' },
      h('div', { className: 'stack' },
        h('h1', {}, t`Собирай слова из любимых сериалов`),
        h('p', {}, t`Скачай слова из Language Reactor в Excel и загрузи сюда. Перевод и реплики перенесутся сами, а сайт добавит произношение и фото.`),
        h('a', { className: 'button primary big', href: '#/import' }, t`Добавить слова`)),
      deck([{ word: 'squirrel' }, { word: 'hatch' }, { word: 'wander' }])));
  }
  const due = sessionCards();
  show(
    h('section', { className: 'hero' },
      h('div', { className: 'stack' },
        h('h1', {}, due.length ? t`Сейчас ${wordsCount(due.length)}` : t`На сегодня всё`),
        h('p', {}, due.length ? t`Новые слова и те, что пора вспомнить.` : t`Следующее повторение ${dueText(Math.min(...inSet().map((c) => c.due)))}.`),
        due.length > 0 && h('a', { className: 'button primary big', href: '#/study' }, t`Начать`)),
      deck([...due, ...inSet()].filter(pic).slice(0, 3))),
    weekStrip(),
    storyCard(),
    h('div', { className: 'row' }, h('h2', {}, t`Сеты`), h('a', { className: 'button', href: '#/compose' }, t`Составить сет`)),
    h('div', { className: 'sets' }, sets.map((name) => {
      const list = inSet(name), ready = sessionCards(name).length;
      const learned = list.filter((c) => c.ivl >= 21).length, started = list.filter((c) => c.due).length;
      return h('div', { className: 'set' },
        thumb(list.find(pic)),
        h('div', {},
          h('strong', {}, h('a', { href: link('set', name) }, name)),
          h('p', { className: 'muted small' }, t`${wordsCount(list.length)}, начато ${started}, выучено ${learned}`),
          h('progress', { max: list.length, value: started, 'aria-label': t`Начатые слова` })),
        ready ? h('a', { className: 'button', href: link('study', name) }, t`Учить ${ready}`) : h('span', { className: 'muted small' }, t`Повторять рано`));
    })),
    h('div', { className: 'extras' },
      h('p', {}, h('a', { href: reminderUrl(), target: '_blank', rel: 'noreferrer' }, t`Напоминать каждый день в Google Календаре`)),
      !matchMedia('(display-mode: standalone)').matches && h('button', { className: 'link', onclick: install }, t`Установить на телефон`),
      h('button', { className: 'link', onclick: setPexels }, t`Фото Pexels`), h('span', { className: 'muted small' }, hasPexels() ? t` подключены` : t` не подключены: фото подбираются только к простым словам`),
      h('button', { className: 'link', onclick: setGiphy }, t`Гифки GIPHY`), h('span', { className: 'muted small' }, giphyKey() ? t` подключены` : t` не подключены: гифку можно вставить ссылкой`)));
}

let installEvent = null;
addEventListener('beforeinstallprompt', (e) => { e.preventDefault(); installEvent = e; });
async function install() {
  if (installEvent) { installEvent.prompt(); installEvent = null; return; }
  ask(t`Открой сайт на телефоне. Android: меню браузера, «Установить приложение». iPhone: в Safari кнопка «Поделиться», «На экран „Домой“».`, t`Понятно`);
}
if (location.protocol.startsWith('http')) navigator.serviceWorker?.register('sw.js');

// Opens a ready-made daily event, the user only has to press Save
function reminderUrl() {
  const day = new Date(Date.now() + 864e5).toLocaleDateString('sv').replace(/-/g, '');
  const site = location.protocol.startsWith('http') ? location.origin + location.pathname : '';
  return 'https://calendar.google.com/calendar/render?' + new URLSearchParams({ action: 'TEMPLATE', text: t`Английский: повторить слова`, details: site, dates: `${day}T190000/${day}T191500`, recur: 'RRULE:FREQ=DAILY' });
}

// A fan of the next cards
const deck = (list) => h('div', { className: 'deck', 'aria-hidden': 'true' }, list.map((c) => h('div', {}, pic(c) && h('img', { src: pic(c), alt: '' }), h('span', {}, c.word))));

async function setGiphy() {
  const key = await ask(t`Вставь бесплатный ключ с сайта developers.giphy.com. Он сохранится только в этом браузере.`, t`Сохранить`, giphyKey());
  if (key === null) return;
  localStorage.setItem('giphy', key);
  if (key) {
    const list = inSet().filter((c) => c.pos === 'verb' && !c.image && !c.gif);
    list.forEach((c) => { c.done = 0; });
    if (list.length) await save(...list);
    toast(t`Готово. Открой сет и нажми «Дополнить»: сайт подберёт гифки к глаголам.`);
  }
  route();
}

async function setPexels() {
  const key = await ask(t`Вставь бесплатный ключ с сайта pexels.com/api. Он сохранится только в этом браузере.`, t`Сохранить`, pexelsKey());
  if (key === null) return;
  localStorage.setItem('pexels', key);
  if (key) {
    const list = inSet().filter((c) => !c.image);
    list.forEach((c) => { c.done = 0; });
    if (list.length) await save(...list);
    toast(t`Готово. Открой сет и нажми «Дополнить»: сайт подберёт фото.`);
  }
  route();
}

function dueText(due) {
  if (!due) return t`новое`;
  if (due <= Date.now()) return t`пора повторить`;
  const days = Math.round((new Date(due).setHours(0, 0, 0, 0) - new Date().setHours(0, 0, 0, 0)) / 864e5);
  return days === 0 ? t`сегодня` : days === 1 ? t`завтра` : t`через ${daysCount(days)}`;
}

function wordRow(card) {
  return h('div', { className: 'word', id: 'w-' + card.id },
    pic(card) || card.gif ? thumb(card) : h('button', { className: 'thumb', onclick: () => editCard(card), 'aria-label': t`Добавить фото к ${card.word}` }, t`+ фото`),
    h('div', {},
      h('b', { lang: 'en' }, card.word), h('span', { className: 'muted small' }, accent === 'uk' ? card.ipaUk : card.ipaUs),
      card.pos && h('span', { className: 'muted small' }, ' ' + card.pos),
      h('p', {}, meaning(card) || h('span', { className: 'muted' }, t`перевода пока нет`)),
      h('p', { className: 'muted small' }, dueText(card.due))),
    h('div', { className: 'row' },
      h('button', { onclick: () => playWord(card), 'aria-label': t`Послушать ${card.word}` }, icon('sound')),
      h('button', { onclick: () => editCard(card) }, t`Изменить`),
      h('button', { onclick: () => removeWord(card), 'aria-label': t`Удалить ${card.word}` }, icon('trash'))));
}

async function renameSet(set) {
  const name = await ask(t`Новое название сета`, t`Переименовать`, set);
  if (!name || name === set) return;
  if (enriching === set) return toast(t`Подожди, пока дополнятся слова.`);
  const list = inSet(set);
  list.forEach((c) => {
    if (c.set === set) c.set = name;
    if (c.sets) c.sets = [...new Set(c.sets.map((s) => (s === set ? name : s)))].filter((s) => s !== c.set);
  });
  await save(...list);
  location.hash = link('set', name);
}

// A word that belongs to several sets only leaves the open one
async function removeWord(card) {
  const [, page, arg] = location.hash.split('/').map(decodeURIComponent);
  const all = [card.set, ...(card.sets || [])], rest = all.filter((s) => s !== arg);
  if (page === 'set' && rest.length && rest.length < all.length) {
    if (!await ask(t`Убрать «${card.word}» из этого сета? В других сетах слово останется.`, t`Убрать`)) return;
    card.set = rest[0];
    card.sets = rest.slice(1);
    await save(card);
  } else {
    if (!await ask(t`Удалить слово «${card.word}»?`, t`Удалить`)) return;
    await remove(card);
  }
  route();
}

function setView(set) {
  const list = inSet(set).sort((a, b) => a.created - b.created);
  if (!list.length) return void (location.hash = '');
  const ready = sessionCards(set).length, missing = list.filter((c) => c.done !== DONE).length;
  const status = h('p', { id: 'status', className: 'muted' });
  status.dataset.set = set;
  show(h('div', { className: 'stack' },
    h('div', { className: 'row' }, h('h1', {}, set), h('button', { onclick: () => renameSet(set) }, icon('edit'), t`Название`)),
    h('div', { className: 'row' },
      ready ? h('a', { className: 'button primary big', href: link('study', set) }, t`Учить ${ready}`) : h('p', {}, t`Все слова повторены. Возвращайся позже.`),
      h('a', { className: 'button', href: link('import', set) }, t`Добавить слова`),
      h('button', { onclick: () => editCard({ id: crypto.randomUUID(), set, word: '', created: Date.now() }) }, t`Новая карточка`),
      missing > 0 && !enriching && h('button', { onclick: () => { enrich(set); setView(set); } }, t`Дополнить ${missing}`)),
    status,
    canPlay(set) && h('div', { className: 'games' },
      h('a', { href: link('match', set) }, h('strong', {}, t`Найди пары`), t`Соедини слова со значениями на время`),
      h('a', { href: link('truth', set) }, h('strong', {}, t`Верно или нет?`), t`Минута на скорость`),
      h('a', { href: link('rain', set) }, h('strong', {}, t`Дождь слов`), t`Поймай слово, пока значение не упало`),
      gapCards(set).length > 0 && h('a', { href: link('gap', set) }, h('strong', {}, t`Пропуск в реплике`), t`Верни слово на место`)),
    h('div', { className: 'words' }, list.map(wordRow)),
    h('div', { className: 'row' },
      h('button', { className: 'link', onclick: () => shareSet(set) }, t`Поделиться сетом`),
      h('button', { className: 'link danger', onclick: async () => {
        // Words that also belong to other sets stay there.
        const only = list.filter((c) => c.set === set && !c.sets?.length), shared = list.filter((c) => !only.includes(c));
        if (!await ask(t`Удалить сет «${set}»? ${only.length ? t`Вместе с ним удалится ${wordsCount(only.length)}, вернуть можно будет только из копии.` : t`Слова останутся в других сетах.`}`, t`Удалить`)) return;
        shared.forEach((c) => {
          const rest = [c.set, ...(c.sets || [])].filter((s) => s !== set);
          c.set = rest[0];
          c.sets = rest.slice(1);
        });
        if (shared.length) await save(...shared);
        if (only.length) await remove(...only);
        location.hash = '';
      } }, t`Удалить сет`))));
}

// ---------- Custom set from existing words ----------
function composeView() {
  const chosen = new Set();
  const name = h('input', { placeholder: t`Например, Самые трудные`, maxLength: 80 });
  const button = h('button', { className: 'primary big', disabled: true, onclick: async () => {
    const target = name.value.trim();
    if (!target) { name.focus(); return toast(t`Напиши название сета.`); }
    const list = [...chosen].filter((c) => c.set !== target);
    list.forEach((c) => { c.sets = [...new Set([...(c.sets || []), target])]; });
    if (list.length) await save(...list);
    location.hash = link('set', target);
  } }, t`Выбери слова`);
  const rows = inSet().sort((a, b) => a.word.localeCompare(b.word)).map((c) => {
    const box = h('input', { type: 'checkbox', onchange: () => {
      if (box.checked) chosen.add(c); else chosen.delete(c);
      button.disabled = !chosen.size;
      button.textContent = chosen.size ? t`Собрать сет: ${wordsCount(chosen.size)}` : t`Выбери слова`;
    } });
    const row = h('label', { className: 'word' }, thumb(c), h('div', {}, h('b', { lang: 'en' }, c.word), h('p', {}, c.translation), h('p', { className: 'muted small' }, c.set)), box);
    return { row, text: `${c.word} ${c.translation} ${c.set}`.toLowerCase() };
  });
  const search = h('input', { type: 'search', placeholder: t`Слово, перевод или сет`, oninput: () => rows.forEach((r) => { r.row.hidden = !r.text.includes(search.value.trim().toLowerCase()); }) });
  show(h('div', { className: 'stack' },
    h('h1', {}, t`Составить сет`),
    h('p', {}, t`Отметь слова из любых сетов. Прогресс у них останется общий.`),
    h('label', { className: 'field wide' }, t`Название`, name),
    h('label', { className: 'field wide' }, t`Найти`, search),
    h('div', { className: 'words' }, rows.map((r) => r.row)),
    h('div', { className: 'grades wide' }, button)));
}

// ---------- Import ----------
const PROMPT = `Составь таблицу для изучения английских слов. Ответь только таблицей в блоке кода, разделитель колонок |, первая строка ровно такая:
word | translation | definition | example | example translation
translation: перевод на русский. definition: простое объяснение на английском. example: живой пример из разговорной речи с этим словом. example translation: перевод примера на русский.
Слова:
`;

function importView(set = '', given = null) {
  const name = h('input', { value: set, placeholder: t`Например, Рик и Морти, 2 сезон`, maxLength: 80 });
  name.setAttribute('list', 'set-names');
  const preview = h('div', { className: 'stack wide' });
  const text = h('textarea', { rows: 6, placeholder: t`stubborn - упрямый\nsquirrel - белка` });
  const file = h('input', { type: 'file', accept: '.json,.ndjson,.xlsx,.csv,.tsv,.txt,.zip' });

  const guard = (fn) => async () => {
    try { await fn(); } catch (e) { preview.replaceChildren(h('p', { className: 'error' }, tr(e.message))); }
  };
  const add = async (list) => {
    const target = name.value.trim();
    if (!target) { name.focus(); return toast(t`Напиши название сета.`); }
    const existing = new Map(inSet(target).map((c) => [normalize(c.word), c]));
    const enriched = list.flatMap((c) => {
      const old = existing.get(normalize(c.word || ''));
      if (!old || old.frames?.length || !c.frames?.length) return [];
      return [Object.assign(old, { clip: c.clip, frames: c.frames })];
    });
    const seen = new Set(existing.keys());
    const fresh = list.filter((c) => c.word && !seen.has(normalize(c.word)) && seen.add(normalize(c.word)));
    if (!fresh.length && !enriched.length) return toast(t`Все эти слова уже есть в сете.`);
    const now = Date.now();
    await save(...enriched, ...fresh.map(({ show: _show, ...c }, i) => ({ ...c, id: crypto.randomUUID(), set: target, created: now + i })));
    navigator.storage?.persist?.();
    const skipped = list.length - fresh.length;
    toast(enriched.length ? t`Кадры и звук добавлены: ${wordsCount(enriched.length)}. Новых: ${fresh.length}` : t`Добавлено: ${wordsCount(fresh.length)}${skipped ? t`. Повторов и пустых строк пропущено: ${skipped}` : ''}`);
    enrich(target);
    location.hash = link('set', target);
  };

  const previewCards = (list) => {
    if (!list.length) throw new Error(t`В этом файле нет сохранённых слов.`);
    if (!name.value) name.value = list[0].show || '';
    preview.replaceChildren(
      h('h2', {}, t`Нашлось ${wordsCount(list.length)}`),
      h('button', { className: 'primary big', onclick: () => add(list) }, t`Добавить в сет`),
      h('div', { className: 'words' }, list.map((c) => h('div', { className: 'word' }, thumb(c),
        h('div', {}, h('b', { lang: 'en' }, c.word), h('p', {}, c.translation), h('p', { className: 'muted small', lang: 'en' }, c.example))))));
  };

  const previewTable = (rows) => {
    if (!rows.length) throw new Error(t`Здесь нет слов. Проверь файл или текст.`);
    const { header, fields } = guessColumns(rows);
    const body = header ? rows.slice(1) : rows;
    const selects = rows[0].map((title, i) => {
      const el = h('select', { 'aria-label': t`Колонка ${i + 1}` }, h('option', { value: '' }, t`Не брать`),
        Object.entries(FIELDS).map(([value, label]) => h('option', { value }, tr(label))));
      el.value = fields[i];
      return el;
    });
    preview.replaceChildren(
      h('h2', {}, t`Нашлось ${wordsCount(body.length)}`),
      h('p', {}, t`Проверь, что лежит в колонках. Если сайт ошибся, выбери другое.`),
      h('div', { className: 'table' }, h('table', {},
        h('thead', {}, h('tr', {}, selects.map((s) => h('th', {}, s)))),
        h('tbody', {}, rows.slice(0, 6).map((r) => h('tr', {}, r.map((c) => h('td', {}, c))))))),
      h('button', { className: 'primary big', onclick: () => {
        const chosen = selects.map((s) => s.value);
        if (!chosen.includes('word')) return toast(t`Выбери колонку, где лежат английские слова.`);
        add(body.map((r) => {
          const c = {};
          chosen.forEach((f, i) => { if (f) c[f] ||= r[i]; });
          return c;
        }));
      } }, t`Добавить в сет`));
  };

  file.onchange = guard(async () => {
    const f = file.files[0];
    if (!f) return;
    const buffer = await f.arrayBuffer();
    if (/\.(nd)?json$/i.test(f.name)) previewCards(parseReactor(decodeText(buffer)));
    else {
      const rows = await parseFile(buffer);
      const list = reactorTable(rows);
      if (list) previewCards(list);
      else previewTable(rows);
    }
  });

  show(h('div', { className: 'stack' },
    h('h1', {}, t`Добавить слова`),
    h('label', { className: 'field wide' }, t`Сет`, name),
    h('datalist', { id: 'set-names' }, setNames().map((value) => h('option', { value }))),
    h('label', { className: 'field wide' }, t`Файл из Language Reactor, Excel или CSV`, file),
    h('p', { className: 'muted small' }, t`Хочешь кадры и голоса из серии? Загрузи из Language Reactor ещё и JSON в тот же сет: они добавятся к словам.`),
    h('label', { className: 'field wide' }, t`Или вставь слова: списком, парами или ответом ChatGPT`, text),
    h('div', { className: 'row' },
      h('button', { className: 'primary', onclick: guard(() => previewTable(parseText(text.value))) }, t`Разобрать текст`),
      h('button', { onclick: async () => {
        await navigator.clipboard.writeText(PROMPT + text.value.trim());
        toast(t`Запрос скопирован. Отправь его в ChatGPT, а ответ вставь сюда.`);
      } }, t`Скопировать запрос для ChatGPT`)),
    preview));
  if (given) {
    previewCards(given);
    preview.scrollIntoView();
  }
}

// ---------- Card editor ----------
async function shrink(blob) {
  if (blob.type === 'image/gif') { // redrawing would stop the animation
    if (blob.size > 6e5) throw new Error(t`Эта гифка больше 600 КБ. Найди её на giphy.com и вставь ссылку.`);
    return new Promise((resolve) => { const r = new FileReader(); r.onload = () => resolve(r.result); r.readAsDataURL(blob); });
  }
  let bitmap;
  try { bitmap = await createImageBitmap(blob); } catch { throw new Error(t`Это не похоже на картинку. Подойдёт JPG, PNG или WebP.`); }
  const k = Math.min(1, 900 / Math.max(bitmap.width, bitmap.height));
  const canvas = h('canvas', { width: Math.round(bitmap.width * k), height: Math.round(bitmap.height * k) });
  const ctx = canvas.getContext('2d');
  ctx.fillStyle = '#fff';
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
  return canvas.toDataURL('image/jpeg', 0.85);
}

function editCard(card) {
  const isNew = !cards.has(card.id);
  let image = card.image || '', gif = card.gif || '', gifs = [];
  let choices = [...new Set([image, ...(card.frames || [])].filter(Boolean))];
  const inputs = {};
  const field = (key, label, wide, long) => {
    inputs[key] = h(long ? 'textarea' : 'input', { value: card[key] || '', ...(long && { rows: 2 }) });
    return h('label', { className: 'field' + (wide ? ' wide' : '') }, label, inputs[key]);
  };
  const photos = h('div', { className: 'photos wide' });
  const player = h('div', { className: 'wide' });
  const drawGif = () => player.replaceChildren(...(gif ? [gifPlayer(gif), h('button', { type: 'button', className: 'link', onclick: () => { gif = ''; drawGif(); drawPhotos(); } }, t`Убрать гифку`)] : []));
  const drawPhotos = () => photos.replaceChildren(...(gifs.length ? gifs.map((g) =>
    h('button', { type: 'button', 'aria-pressed': g.id === gif, 'aria-label': t`Выбрать гифку`, onclick: () => { gif = g.id; drawGif(); drawPhotos(); } }, h('img', { src: g.src, alt: '' }))) : choices.map((src) =>
    h('button', { type: 'button', 'aria-pressed': src === image, 'aria-label': t`Выбрать фото`, onclick: () => { image = src === image ? '' : src; gif = ''; drawGif(); drawPhotos(); } }, h('img', { src, alt: '' })))));
  const takePhoto = async (blob) => {
    try { image = await shrink(blob); } catch (e) { note.textContent = e.message; return; }
    choices.unshift(image); gif = ''; gifs = []; drawGif(); drawPhotos();
  };

  const query = h('input', { value: card.word, 'aria-label': t`Что искать` });
  const note = h('p', { className: 'muted small wide' }, t`Можно скопировать любую картинку или ссылку на гифку и нажать здесь Ctrl+V. Для мультиков и кино допиши к слову cartoon или movie.`);
  let page = 0;
  const more = h('button', { type: 'button', hidden: true, onclick: () => (gifs.length ? findGifs(page + 1) : search(page + 1)) }, t`Показать ещё`);
  const findGifs = async (next = 0) => {
    if (!giphyKey()) {
      open('https://giphy.com/search/' + encodeURIComponent(photoQuery(card, query.value.trim())), '_blank', 'noreferrer');
      note.textContent = t`Открыла GIPHY. Скопируй ссылку на гифку (Share, Copy Link) и нажми здесь Ctrl+V.`;
      return;
    }
    note.textContent = t`Ищу…`;
    try {
      const found = await giphy(photoQuery(card, query.value.trim()), 24, next * 24);
      page = next;
      gifs = next ? [...gifs, ...found] : found;
      more.hidden = !found.length;
      note.textContent = found.length ? t`Нажми на подходящую гифку. Powered by GIPHY.` : t`Ничего не нашлось. Попробуй другое слово по-английски.`;
      drawPhotos();
    } catch (e) { note.textContent = e.message; }
  };
  const search = async (next) => {
    note.textContent = t`Ищу…`;
    more.disabled = true;
    try {
      const found = (await findPhotos(card, query.value.trim(), next)).filter((src) => !choices.includes(src));
      page = next;
      gifs = [];
      // A new search replaces the old results, but keeps the chosen photo and the frames
      choices = next ? [...choices, ...found] : [...new Set([image, ...(card.frames || []), ...found].filter(Boolean))];
      more.hidden = !found.length;
      note.textContent = !found.length ? (next ? t`Больше фото не нашлось. Попробуй другое слово по-английски.` : t`Ничего не нашлось. Попробуй другое слово по-английски.`)
        : hasPexels() ? t`Нажми на подходящее фото. Снимки с Pexels.` : t`Нажми на подходящее фото.`;
      drawPhotos();
    } catch (e) {
      note.textContent = e instanceof Limit && !hasPexels() ? t`Поиск фото сейчас недоступен. Попробуй через минуту или вставь картинку через Ctrl+V.` : e.message;
    }
    more.disabled = false;
  };
  const upload = h('input', { type: 'file', accept: 'image/*', className: 'hidden', onchange: () => upload.files[0] && takePhoto(upload.files[0]) });
  dialog.onpaste = (e) => {
    const item = [...e.clipboardData.items].find((i) => i.type.startsWith('image/'));
    if (item) { e.preventDefault(); return takePhoto(item.getAsFile()); }
    const text = e.clipboardData.getData('text').trim(), id = giphyId(text);
    if (id) { e.preventDefault(); gif = id; drawGif(); drawPhotos(); note.textContent = t`Гифка добавлена. Нажми «Сохранить».`; }
    else if (/^https:\/\/\S+\.(gif|webp|jpe?g|png)(\?\S*)?$/i.test(text)) { // a direct link to a picture on any site
      e.preventDefault();
      image = text; choices = [...new Set([text, ...choices])]; gif = ''; gifs = [];
      drawGif(); drawPhotos();
      note.textContent = t`Картинка по ссылке добавлена. Если её не видно, сайт запрещает показ: выбери другую.`;
    }
  };

  dialog.replaceChildren(h('form', { className: 'form', onsubmit: async (e) => {
    e.preventDefault();
    const word = clean(inputs.word.value);
    if (!word) return inputs.word.focus();
    // The old word's pronunciation, part of speech and form no longer apply: look them up again.
    if (word !== card.word) Object.assign(card, { audioUk: '', audioUs: '', audioAny: '', ipaUk: '', ipaUs: '', pos: '', alsoPos: [], form: '', more: [], family: [], phrasal: [], done: 0 });
    for (const k in inputs) card[k] = clean(inputs[k].value);
    card.image = image;
    card.gif = gif;
    await save(card);
    dialog.close();
    if (!study) route(); // keep the current card during a study session
    enrich(card.set);
  } },
    h('h2', { className: 'wide' }, isNew ? t`Новая карточка` : t`Изменить карточку`),
    field('word', t`Слово`), field('translation', t`Перевод`),
    field('example', t`Пример`, true, true), field('exampleTr', t`Перевод примера`, true, true), field('definition', t`Определение`, true, true),
    h('h2', { className: 'wide' }, t`Фото или гифка`), player, photos,
    h('div', { className: 'type wide' }, query, h('button', { type: 'button', onclick: () => search(0) }, t`Найти фото`), h('button', { type: 'button', onclick: () => findGifs() }, t`Найти гифку`), h('label', { className: 'button' }, t`С компьютера`, upload)),
    h('div', { className: 'row wide' }, more, note),
    h('p', { className: 'small wide' }, h('a', { target: '_blank', rel: 'noreferrer', href: 'https://www.google.com/search?udm=2&q=' + encodeURIComponent(card.word), onclick() { this.href = 'https://www.google.com/search?udm=2&q=' + encodeURIComponent(query.value || inputs.word.value); } }, t`Открыть картинки Google`)),
    h('div', { className: 'row wide' },
      h('button', { className: 'primary' }, t`Сохранить`),
      h('button', { type: 'button', onclick: () => dialog.close() }, t`Отмена`),
      !isNew && h('button', { type: 'button', className: 'link danger', onclick: async () => {
        dialog.close();
        if (!await ask(t`Удалить слово «${card.word}»?`, t`Удалить`)) return;
        await remove(card);
        route();
      } }, t`Удалить`))));
  drawGif();
  drawPhotos();
  dialog.showModal();
}

// ---------- Backup ----------
document.getElementById('backup').onclick = () => {
  if (!cards.size) return toast(t`Пока нечего сохранять.`);
  const url = URL.createObjectURL(new Blob([JSON.stringify({ flashcards: 1, cards: [...cards.values()] })], { type: 'application/json' }));
  h('a', { href: url, download: `wordberry-${new Date().toLocaleDateString('sv')}.json` }).click();
  setTimeout(() => URL.revokeObjectURL(url), 60000);
};
document.getElementById('restore').onchange = async (e) => {
  const file = e.target.files[0];
  e.target.value = '';
  let list;
  try { list = JSON.parse(await file.text()); } catch { /* the shared message below covers this */ }
  if (!list?.flashcards || !Array.isArray(list.cards) || !list.cards.every((c) => ['id', 'word', 'set'].every((k) => typeof c?.[k] === 'string'))) {
    return toast(t`Это не копия с этого сайта. Слова из Language Reactor загружай через «Добавить слова».`);
  }
  if (!await ask(t`Восстановить ${wordsCount(list.cards.length)}? У слов, которые уже есть, прогресс станет таким, как в копии.`, t`Восстановить`)) return;
  await save(...list.cards);
  toast(t`Слова восстановлены.`);
  route();
};

// ---------- Meaning language ----------
const langButton = document.getElementById('lang');
function drawLang() { [...langButton.children].forEach((el) => el.toggleAttribute('data-on', el.dataset.lang === lang)); }
langButton.onclick = () => {
  lang = lang === 'en' ? 'ru' : 'en';
  localStorage.setItem('lang', lang);
  drawLang();
  if (study) nextCard(); else route();
};
drawLang();

// ---------- Navigation ----------
function route() {
  const [, page, arg] = location.hash.split('/').map(decodeURIComponent);
  study = null;
  clearInterval(gameTimer);
  if (page === 'set') setView(arg);
  else if (page === 'study') studyView(arg);
  else if (page === 'match') matchView(arg);
  else if (page === 'truth') truthView(arg);
  else if (page === 'rain') rainView(arg);
  else if (page === 'gap') gapView(arg);
  else if (page === 'stats') statsView();
  else if (page === 'hard') studyView('', hardCards());
  else if (page === 'test') testView();
  else if (page === 'share') sharedView(arg);
  else if (page === 'compose') composeView();
  else if (page === 'import') importView(arg);
  else homeView();
}
addEventListener('hashchange', () => { player.pause(); speechSynthesis.cancel(); dialog.close(); route(); scrollTo(0, 0); });

openDb().then(() => { route(); startSync(); }, () => show(h('p', { className: 'error' }, t`Браузер не даёт сохранять данные. Открой сайт в обычном окне, не в режиме инкогнито.`)));
