// Logic without UI: file parsing, column guessing, spaced repetition.

const FIELDS = {
  word: 'Слово',
  translation: 'Перевод',
  example: 'Пример',
  exampleTr: 'Перевод примера',
  definition: 'Определение',
};

const HEADERS = {
  word: /^(word|term|phrase|english|слово|фраза|термин)s?$/i,
  translation: /^((word )?translation|перевод|meaning|russian)$/i,
  example: /^(example|context|sentence|subtitle|пример|контекст|предложение)s?$/i,
  exampleTr: /^(example|context|sentence|subtitle)[ _]?translation$|^перевод (примера|предложения|контекста)$/i,
  definition: /^(definition|определение|объяснение)$/i,
};

// Language Reactor Excel headers: "Translation" is the subtitle's translation, the word's own is in "Word definition".
const REACTOR = { Lemma: 'word', Word: 'form', 'Word definition': 'translation', Subtitle: 'example', Translation: 'exampleTr', 'Part of speech': 'pos', 'Video title': 'scene' };

const clean = (s) => String(s ?? '').replace(/<[^>]*>/g, ' ').replace(/&nbsp;/g, ' ').replace(/\s+/g, ' ').trim();

function splitDelimited(text, delim) {
  const rows = [];
  let row = [], cell = '', quoted = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (quoted) {
      if (ch !== '"') cell += ch;
      else if (text[i + 1] === '"') { cell += '"'; i++; }
      else quoted = false;
    } else if (ch === '"' && cell === '' && text.indexOf('"', i + 1) > 0) quoted = true;
    else if (ch === delim) { row.push(cell); cell = ''; }
    else if (ch === '\n') { row.push(cell); rows.push(row); row = []; cell = ''; }
    else cell += ch;
  }
  row.push(cell);
  rows.push(row);
  return rows;
}

// Turns CSV/TSV text, a "word - translation" list or a ChatGPT table into rows and columns.
function parseText(text, isFile = false) {
  text = text.replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n').replace(/^\s*```.*$/gm, '');
  const lines = text.split('\n').filter((l) => l.trim());
  const most = (re) => lines.filter((l) => re.test(l)).length >= lines.length * 0.6;
  const dash = /\s+[-–—=]\s+|:\s+/;
  let rows;
  if (most(/\t/)) rows = splitDelimited(text, '\t');
  else if (most(/\|/)) rows = lines.map((l) => l.trim().replace(/^\||\|$/g, '').split('|'));
  else if (most(/;/)) rows = splitDelimited(text, ';');
  else if (!isFile && lines.some((l) => l.search(dash) > 0)) {
    rows = lines.map((l) => {
      const m = l.match(dash);
      return m ? [l.slice(0, m.index), l.slice(m.index + m[0].length)] : [l];
    });
  } else if (most(/,/)) rows = splitDelimited(text, ',');
  else rows = lines.map((l) => [l]);
  return tidyRows(rows);
}

function tidyRows(rows) {
  rows = rows.map((r) => r.map(clean)).filter((r) => r.some((c) => c && !/^:?-{2,}:?$/.test(c)));
  const width = rows.reduce((w, r) => Math.max(w, r.length), 0);
  return rows.map((r) => Array.from({ length: width }, (_, i) => r[i] ?? ''));
}

// Returns { header, fields }: whether there is a header row and what each column holds.
function guessColumns(rows) {
  if (!rows.length) return { header: false, fields: [] };
  const byName = rows[0].map((c) => Object.keys(HEADERS).find((f) => HEADERS[f].test(c.replace(/_/g, ' '))) || '');
  const fields = byName.map((f, i) => (byName.indexOf(f) === i ? f : ''));
  const at = fields.indexOf('word');
  if (at >= 0 && !rows.slice(1).some((r) => r[at] === rows[0][at])) return { header: true, fields };

  const cols = rows[0].map((_, i) => {
    const cells = rows.map((r) => r[i]).filter(Boolean);
    const share = (re) => cells.filter((c) => re.test(c)).length / (cells.length || 1);
    return {
      i,
      cyr: share(/[а-яёіїєґ]/i) > 0.5,
      lat: share(/^[^а-яёіїєґ]*[a-z][^а-яёіїєґ]*$/i) > 0.5 && share(/https?:|^\d|[\w-]+\.(jpg|png|mp3)|\|/i) < 0.3,
      words: cells.reduce((n, c) => n + c.split(' ').length, 0) / (cells.length || 1),
      distinct: new Set(cells).size / (cells.length || 1),
    };
  });
  const out = rows[0].map(() => '');
  const assign = (list, short, long) => {
    // Columns with the same value in every row, such as "Word" or "en", do not hold words.
    const useful = list.filter((c) => rows.length < 3 || c.distinct > 0.5).sort((a, b) => a.words - b.words || a.i - b.i);
    if (!useful.length) return;
    out[useful[0].i] = short;
    const last = useful[useful.length - 1];
    if (last !== useful[0] && last.words > 2) out[last.i] = long;
  };
  assign(cols.filter((c) => c.lat), 'word', 'example');
  assign(cols.filter((c) => c.cyr), 'translation', 'exampleTr');
  return { header: false, fields: out };
}

const POS = { NOUN: 'noun', VERB: 'verb', ADJ: 'adjective', ADV: 'adverb' };
const toPos = (tag) => POS[(tag || '').toUpperCase()] || '';

// Turns a Language Reactor Excel file into cards. Returns null for other tables.
function reactorTable(rows) {
  if (rows[0]?.[0] !== 'Item key') return null;
  return rows.slice(1).map((r) => {
    const c = {};
    rows[0].forEach((title, i) => { if (REACTOR[title]) c[REACTOR[title]] = r[i]; });
    // Subtitles saved whole have no word, so the subtitle itself is the card.
    if (!c.word) Object.assign(c, { word: c.form || c.example, translation: c.translation || c.exampleTr, example: c.form ? c.example : '', exampleTr: c.form ? c.exampleTr : '' });
    return { ...c, pos: toPos(c.pos), show: (c.scene || '').split(/ E\d+ /)[0] };
  }).filter((c) => c.word);
}

// Language Reactor JSON: besides words it holds frames and the audio of each line.
function parseReactor(text) {
  text = text.replace(/^\uFEFF/, '').trim();
  let items;
  try {
    items = text.startsWith('[') ? JSON.parse(text) : text.split('\n').map((l) => JSON.parse(l));
  } catch {
    throw new Error('Не получилось прочитать JSON. Скачай файл из Language Reactor ещё раз.');
  }
  return items.map((x) => {
    const phrase = x?.context?.phrase;
    const line = clean(phrase?.subtitles?.[1]);
    const lineTr = clean(phrase?.hTranslations?.[1] || phrase?.mTranslations?.[1]);
    const token = phrase?.subtitleTokens?.[1]?.[x.context.wordIndex];
    const word = clean(x?.word?.text) || line;
    if (!word) return null;
    const start = phrase?.reference?.startTime_ms ?? 0;
    const frames = [phrase?.thumb_prev, phrase?.thumb_next]
      .filter((f) => /^data:image\//.test(f?.dataURL))
      .sort((a, b) => Math.abs(a.time - start) - Math.abs(b.time - start))
      .map((f) => f.dataURL);
    const isWord = Boolean(x.word?.text);
    return {
      word,
      form: isWord ? clean(token?.form?.text) : '',
      pos: isWord ? toPos(token?.pos) : '',
      translation: isWord ? clean((x.wordTranslationsArr || []).join(', ')) : lineTr,
      example: isWord ? line : '',
      exampleTr: isWord ? lineTr : '',
      frames,
      clip: x.audio?.source === 'movie' && /^data:audio\//.test(x.audio.dataURL) ? x.audio.dataURL : '',
      show: clean(phrase?.reference?.title_arr?.[0]),
      scene: clean((phrase?.reference?.title_arr || []).join(', ')),
    };
  }).filter(Boolean);
}

// The shared part of related words: unification -> unif, resemble -> resembl
function stem(word) {
  const s = word.replace(/(ization|ication|ation|ition|ize|ise|ify|ment|ness|ance|ence|able|ible|ing|ful|less|ous|ive|ity|al|ly|ed|er|or|ion|y|e)$/, '');
  return s.length >= 4 ? s : word;
}

const FAMILY = {
  noun: /^(|ance|ence|ment|ness|ion|ation|ition|ization|ication|er|or|ity|age|ist|ism|al|y|ery)$/,
  verb: /^(|e|ize|ify|y|ate|en)$/,
  adjective: /^(|able|ible|ful|less|ous|ive|al|ic|y|ed|ied|ing|ying|some|ary|ish)$/,
  adverb: /^(|e|i|al|ical|ing|ed|ful|less|ous|ive|some)ly$/,
};
const TAGS = { noun: 'n', verb: 'v', adjective: 'adj', adverb: 'adv' };
const freq = (w) => Number(w.tags?.find((t) => t.startsWith('f:'))?.slice(2) || 0);

// Picks the word family from a Datamuse response: up to two words per part of speech.
function pickFamily(word, found) {
  const root = stem(word);
  const list = found.filter((w) => /^[a-z]+$/.test(w.word) && w.word !== word && w.word.startsWith(root) && freq(w) >= 0.05).sort((a, b) => freq(b) - freq(a));
  const words = new Set(list.map((w) => w.word));
  const out = [];
  for (const [pos, suffix] of Object.entries(FAMILY)) {
    const fits = list.filter((w) => w.tags.includes(TAGS[pos]) && suffix.test(w.word.slice(root.length))
      && !(root === word && root.length < 5 && /(er|ic)$/.test(w.word)) // limb and limber are not related
      && !(pos === 'noun' && /y$/.test(w.word) && w.tags.includes('adj'))
      && !(/[^su]s$/.test(w.word)) && !(/is(e|ed|ing|ation)$/.test(w.word) && words.has(w.word.replace(/is(e|ed|ing|ation)$/, 'iz$1'))) && !out.some((o) => o.word === w.word));
    out.push(...fits.slice(0, 2).map((w) => ({ word: w.word, pos })));
  }
  return out;
}

const PARTICLE = /^\S+ (up|down|out|in|off|on|away|over|into|through|around|back|after|along|by)$/;
const pickPhrasal = (found) => found.filter((w) => w.tags?.includes('v') && PARTICLE.test(w.word)).sort((a, b) => freq(b) - freq(a)).slice(0, 5).map((w) => w.word);

// The part of speech with the most definitions is the usual one: windmill is a noun first, a verb second.
function mainPos(meanings) {
  const count = {};
  for (const m of meanings) count[m.partOfSpeech] = (count[m.partOfSpeech] || 0) + (m.definitions?.length || 0);
  return Object.keys(count).sort((a, b) => count[b] - count[a])[0];
}

// A one or two word definition names the idea better than slang does: barf, "To vomit." -> vomit
function gist(definition = '') {
  const text = definition.toLowerCase().replace(/^\s*(to|an?|the)\s+/, '').replace(/[.;,].*$/s, '').trim();
  return /^[a-z-]+( [a-z-]+)?$/.test(text) ? text : '';
}
// Photos for these words are never added automatically and such files are left out of the search
const EXPLICIT = /sex|genital|crotch|groin|breast|boob|nipple|nud(e|ity|ist)|naked|topless|penis|vagin|vulva|pubi[cs]|buttock|\banus|lingerie|underwear|panties|bikini|erotic|porn|fetish|bondage|masturbat|orgasm|prostitut|stripper/i;

// The GIF number from a copied GIPHY link
function giphyId(text) {
  let url;
  try { url = new URL(text.trim()); } catch { return ''; }
  if (!/(^|\.)giphy\.com$/.test(url.hostname)) return '';
  const parts = url.pathname.split('/').filter(Boolean);
  const id = /^(gifs|stickers|clips|embed)$/.test(parts[0]) ? parts[1]?.split('-').pop() : parts[0] === 'media' ? parts.at(-2) : parts[0]?.replace(/\.gif$/, '');
  return /^[A-Za-z0-9]{8,}$/.test(id || '') ? id : '';
}

// Native recordings from Wiktionary. The accent comes from the file name, or from the speaker if known.
function pickSounds(files) {
  const human = files.filter((f) => /^File:(en-|LL-Q1860)/i.test(f) && /\.(ogg|oga|wav|mp3|flac)$/i.test(f));
  const uk = human.find((f) => /^File:en-(uk|gb)-|\)-Vealhurl-/i.test(f));
  const us = human.find((f) => /^File:en-us-|\)-(Wodencafe|Flame, not lame)-/i.test(f));
  return { uk, us, any: human.find((f) => f !== uk && f !== us) };
}

async function unzip(buffer) {
  const view = new DataView(buffer);
  let end = buffer.byteLength - 22;
  while (end >= 0 && view.getUint32(end, true) !== 0x06054b50) end--;
  if (end < 0) throw new Error('Файл повреждён или это не Excel (.xlsx).');
  const files = {};
  let p = view.getUint32(end + 16, true);
  for (let n = view.getUint16(end + 10, true); n > 0; n--) {
    const method = view.getUint16(p + 10, true), size = view.getUint32(p + 20, true);
    const nameLen = view.getUint16(p + 28, true), at = view.getUint32(p + 42, true);
    const name = new TextDecoder().decode(new Uint8Array(buffer, p + 46, nameLen));
    files[name] = async () => {
      const start = at + 30 + view.getUint16(at + 26, true) + view.getUint16(at + 28, true);
      const data = new Blob([new Uint8Array(buffer, start, size)]);
      const stream = method === 0 ? data.stream() : data.stream().pipeThrough(new DecompressionStream('deflate-raw'));
      return new Response(stream).arrayBuffer();
    };
    p += 46 + nameLen + view.getUint16(p + 30, true) + view.getUint16(p + 32, true);
  }
  return files;
}

function decodeText(buffer) {
  const b = new Uint8Array(buffer);
  if (b[0] === 0xff && b[1] === 0xfe) return new TextDecoder('utf-16le').decode(b);
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(b);
  } catch {
    return new TextDecoder('windows-1251').decode(b); // Russian Excel saves CSV this way
  }
}

async function parseFile(buffer) {
  const b = new Uint8Array(buffer);
  if (b[0] === 0xd0 && b[1] === 0xcf) throw new Error('Это старый формат .xls. Открой файл в Excel и сохрани как .xlsx или CSV.');
  if (b[0] !== 0x50 || b[1] !== 0x4b) return parseText(decodeText(buffer), true);

  const files = await unzip(buffer);
  const names = Object.keys(files);
  const csv = names.find((n) => /\.(csv|tsv)$/i.test(n));
  if (csv) return parseText(decodeText(await files[csv]()), true);
  // shortcut: only the first sheet is read, add a sheet picker if others are needed
  const sheet = names.filter((n) => /^xl\/worksheets\/[^/]+\.xml$/.test(n)).sort()[0];
  if (!sheet) throw new Error('В файле нет ни таблицы Excel, ни CSV.');
  const xml = async (n) => new DOMParser().parseFromString(decodeText(await files[n]()), 'application/xml');
  const all = (node, tag) => [...node.getElementsByTagNameNS('*', tag)];
  const text = (node) => all(node, 't').filter((t) => t.parentNode.localName !== 'rPh').map((t) => t.textContent).join('');
  const shared = files['xl/sharedStrings.xml'] ? all(await xml('xl/sharedStrings.xml'), 'si').map(text) : [];
  return tidyRows(all(await xml(sheet), 'row').map((row) => {
    const cells = [];
    all(row, 'c').forEach((c, i) => {
      const letters = (c.getAttribute('r') || '').replace(/\d/g, '');
      const col = letters ? [...letters].reduce((n, l) => n * 26 + l.charCodeAt(0) - 64, 0) - 1 : i;
      const type = c.getAttribute('t'), v = all(c, 'v')[0]?.textContent ?? '';
      cells[col] = type === 's' ? shared[v] : type === 'inlineStr' ? text(c) : v;
    });
    return Array.from(cells, (c) => c ?? '');
  }));
}

// Interval in days for each grade. 0 means show again in the same session.
function intervals({ ivl = 0, ease = 2.5 }) {
  if (!ivl) return { again: 0, hard: 1, good: 2, easy: 4 };
  const hard = Math.max(ivl + 1, Math.round(ivl * 1.2));
  const good = Math.max(hard + 1, Math.round(ivl * ease));
  return { again: 0, hard, good, easy: Math.max(good + 1, Math.round(ivl * ease * 1.3)) };
}

function review(card, grade, now = new Date()) {
  const ivl = intervals(card)[grade];
  const ease = Math.max(1.3, (card.ease ?? 2.5) + { again: -0.2, hard: -0.15, good: 0, easy: 0.15 }[grade]);
  const due = new Date(now);
  if (ivl) {
    due.setHours(0, 0, 0, 0);
    due.setDate(due.getDate() + ivl);
  }
  return { ivl, ease, due: due.getTime() };
}

// Local calendar day as a number, so that neighbouring days differ by 1
const dayNumber = (d = new Date()) => Math.round(Date.UTC(d.getFullYear(), d.getMonth(), d.getDate()) / 864e5);

// Days studied in a row. Today still counts as open until it ends.
function streaks(days, today = dayNumber()) {
  const all = new Set(days);
  let now = 0, best = 0;
  for (let d = all.has(today) ? today : today - 1; all.has(d); d--) now++;
  for (const d of all) {
    if (all.has(d - 1)) continue;
    let n = 1;
    while (all.has(d + n)) n++;
    best = Math.max(best, n);
  }
  return { now, best };
}

const normalize = (s) => s.toLowerCase().replace(/[’‘`]/g, "'").replace(/[.,!?]/g, '').replace(/^(to|a|an|the)\s+(?=\S)/, '').replace(/\s+/g, ' ').trim();

if (typeof module !== 'undefined') module.exports = { parseText, guessColumns, intervals, review, normalize, decodeText, parseReactor, reactorTable, pickFamily, pickPhrasal, pickSounds, mainPos, dayNumber, streaks, gist, EXPLICIT, giphyId };
