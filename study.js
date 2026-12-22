// Study sessions, exercises and games.

const TASKS = { cards: t`Карточки`, choice: t`Выбрать значение`, listen: t`На слух`, build: t`Собрать из букв`, type: t`Написать` };
const NEW_WORD_PLAN = ['cards', 'choice', 'build', 'type']; // rounds for a new word
const RETRY_PLAN = ['cards', 'choice', 'type'];

let study = null;
let mode = localStorage.getItem('mode') || 'mix';
let gameTimer;

const translated = (list) => list.filter((c) => meaning(c));

function makePlan(card) {
  if (mode !== 'mix') return [mode];
  return card.ivl ? [shuffle(['choice', 'listen', 'build', 'type'])[0]] : NEW_WORD_PLAN;
}

function studyView(set, queue = sessionCards(set)) {
  study = { set, queue, total: queue.length, passed: 0, plans: new Map(queue.map((c) => [c, { tasks: makePlan(c), step: 0 }])) };
  nextCard();
}

function nextCard() {
  const { queue, set, plans } = study;
  if (!queue.length) {
    const more = sessionCards(set).length, passed = study.passed;
    study = null;
    return show(h('div', { className: 'study stack' },
      h('h1', {}, passed ? t`Занятие закончено` : t`Повторять пока нечего`),
      passed > 0 && h('p', {}, t`Пройдено: ${wordsCount(passed)}. Сайт напомнит о каждом, когда придёт время.`),
      h('div', { className: 'row' },
        more > 0 && h('button', { className: 'primary big', onclick: () => studyView(set) }, t`Ещё ${more}`),
        canPlay(set) && h('a', { className: 'button', href: link('match', set || '') }, t`Поиграть в пары`),
        h('a', { className: 'button', href: set ? link('set', set) : '#' }, set ? t`К сету` : t`На главную`))));
  }
  const card = queue[0], plan = plans.get(card);
  let task = plan.tasks[plan.step], options = null;
  // Spelling out a long phrase is painful, and without a meaning there is nothing to ask.
  if (task === 'build' && (card.word.length > 14 || !meaning(card))) task = 'type';
  if (task === 'type' && !meaning(card)) task = 'cards';
  if (task === 'choice' || task === 'listen') {
    const others = [...new Set(shuffle(translated(inSet()).filter((c) => lang === 'ru' || !c.definition === !card.definition)).map((c) => meaning(c)).filter((t) => t !== meaning(card)))];
    if (meaning(card) && others.length) options = shuffle([meaning(card), ...others.slice(0, 3)]);
    else task = 'cards';
  }
  const intro = mode === 'mix' && task === 'cards'; // show everything at once when introducing a word
  Object.assign(study, { card, task, options, intro, revealed: intro, correct: null, picked: null, built: [], mistakes: 0,
    letters: shuffle([...card.word.replace(/\s/g, '')]).map((ch) => ({ ch, used: false })) });
  drawStudy();
  if (!['type', 'build'].includes(task)) playWord(card);
}

function reveal(correct = null, picked = null) {
  Object.assign(study, { revealed: true, correct, picked });
  drawStudy();
  if (['type', 'build'].includes(study.task)) playWord(study.card);
}

const lastStep = () => { const p = study.plans.get(study.card); return p.step >= p.tasks.length - 1; };

// The word finished a round and comes back after a few others
function nextStep() {
  const { card, queue, plans } = study;
  plans.get(card).step++;
  queue.shift();
  queue.splice(4, 0, card);
  nextCard();
}

async function grade(g) {
  const { card, queue, plans } = study;
  // Extra practice of a word that is not due yet must not push its next review further away
  if (isDue(card) || g === 'again') Object.assign(card, review(card, g));
  card.log = [...new Set([...(card.log || []), dayNumber()])];
  if (g === 'again') card.fails = (card.fails || 0) + 1;
  queue.shift();
  if (g === 'again') {
    plans.set(card, { tasks: mode === 'mix' ? RETRY_PLAN : [mode], step: 0 });
    queue.splice(3, 0, card);
  } else study.passed++;
  nextCard();
  await save(card);
}

const RU_POS = { noun: t`существительное`, verb: t`глагол`, adjective: t`прилагательное`, adverb: t`наречие`, interjection: t`междометие`, preposition: t`предлог`, pronoun: t`местоимение`, conjunction: t`союз` };
const posText = (pos) => (uiLang === 'ru' && RU_POS[pos] ? `${pos} (${RU_POS[pos]})` : pos);

// Clicking a word opens a new card for it
function related(title, words, card) {
  return h('div', {}, h('p', { className: 'muted small' }, t`${title}. Нажми, чтобы добавить в сет`),
    h('div', { className: 'chips', lang: 'en' }, words.map(({ word, pos }) => h('button', {
      onclick: () => (inSet(card.set).some((c) => normalize(c.word) === word) ? toast(t`Это слово уже есть в сете.`) : editCard({ id: crypto.randomUUID(), set: card.set, word, pos, created: Date.now() })),
    }, word, pos ? h('small', {}, ' ' + pos) : ''))));
}

function answerDetails(card) {
  return [
    card.pos && h('p', {}, h('span', { className: 'pos' }, posText(card.pos)), card.alsoPos?.length > 0 && h('span', { className: 'muted small' }, t` бывает и ${card.alsoPos.join(', ')}`)),
    card.example && h('div', { className: 'scene' },
      card.image && card.frames?.[0] && h('img', { src: card.frames[0], alt: t`Кадр из серии` }),
      h('div', {},
        h('p', { className: 'line', lang: 'en' }, highlighted(card.example, card), ' ', h('button', { className: 'link', onclick: () => { player.pause(); speak(card.example); }, 'aria-label': t`Послушать пример` }, icon('sound'))),
        lang === 'ru' && card.exampleTr && h('p', { className: 'muted' }, card.exampleTr),
        card.scene && h('p', { className: 'muted small' }, card.scene))),
    h('div', { className: 'row' }, soundButtons(card)),
    lang === 'ru' && card.definition && h('p', { lang: 'en' }, card.definition),
    lang === 'en' && card.definition && card.translation && h('details', {}, h('summary', {}, t`Показать перевод`), card.translation),
    card.more?.length > 0 && h('ul', { className: 'examples', lang: 'en' }, card.more.map((e) => h('li', {}, highlighted(e, card)))),
    card.family?.length > 0 && related(t`Однокоренные слова`, card.family, card),
    card.phrasal?.length > 0 && related(t`Фразовые глаголы`, card.phrasal.map((word) => ({ word })), card),
  ];
}

function typeForm(card) {
  const field = h('input', { autocomplete: 'off', autocapitalize: 'off', spellcheck: false, placeholder: t`Напиши по-английски`, 'aria-label': t`Слово по-английски` });
  const check = (e) => {
    e.preventDefault();
    if (!field.value.trim()) return field.focus();
    reveal([card.word, card.form].filter(Boolean).some((w) => normalize(w) === normalize(field.value)), field.value);
  };
  return h('form', { className: 'type', onsubmit: check }, field, h('button', { className: 'primary' }, t`Проверить`), h('button', { type: 'button', onclick: () => reveal(false) }, t`Не помню`));
}

function buildBoard(card) {
  const { letters, built } = study;
  const target = [...card.word.replace(/\s/g, '')];
  let i = 0;
  const slots = [...card.word].map((ch) => (/\s/.test(ch) ? h('i', {}) : h('b', {}, built[i++] || '')));
  return h('div', { className: 'build', lang: 'en' },
    h('div', { className: 'slots', 'aria-label': t`Собрано: ${built.join('') || t`пока ничего`}` }, slots),
    h('div', { className: 'chips' }, letters.map((l) => h('button', { disabled: l.used, onclick: (e) => {
      if (l.ch !== target[built.length]) {
        study.mistakes++;
        e.currentTarget.classList.remove('shake');
        void e.currentTarget.offsetWidth; // restarts the animation
        return e.currentTarget.classList.add('shake');
      }
      l.used = true;
      built.push(l.ch);
      if (built.length === target.length) reveal(study.mistakes < 3);
      else drawStudy();
    } }, l.ch))),
    h('button', { className: 'link', onclick: () => reveal(false) }, t`Не помню`));
}

function gradeButtons(card, correct) {
  const next = (label, fn) => h('button', { className: 'primary', onclick: fn }, label);
  if (correct === false) return next(t`Дальше`, () => grade('again'));
  if (!lastStep()) return next(study.intro ? t`Запомнила, дальше` : t`Дальше`, nextStep);
  const days = intervals(card);
  const one = (g, label) => h('button', { className: g, onclick: () => grade(g) }, label, h('small', {}, days[g] ? daysCount(days[g]) : t`ещё раз сейчас`));
  return [correct === null && one('again', t`Не помню`), one('hard', t`Трудно`), one('good', t`Помню`), one('easy', t`Легко`)];
}

function drawStudy() {
  const { card, task, intro, revealed, correct, picked, options, passed, total, queue, plans } = study;
  const parts = card.example && splitExample(card.example, card);
  const plan = plans.get(card);
  const left = queue.reduce((n, c) => n + 1 - plans.get(c).step / plans.get(c).tasks.length, 0);
  const hideWord = !revealed && task !== 'cards' && task !== 'choice';
  const hideTranslation = !revealed && ['cards', 'choice', 'listen'].includes(task);
  const setMode = (m) => { mode = m; localStorage.setItem('mode', m); queue.forEach((c) => plans.set(c, { tasks: makePlan(c), step: 0 })); nextCard(); };

  show(h('div', { className: 'study' },
    h('div', { className: 'study-top' },
      h('a', { href: study.set ? link('set', study.set) : '#' }, t`Закончить`),
      h('progress', { max: total, value: total - left, 'aria-label': t`Прогресс занятия` }),
      h('span', { className: 'small' }, t`${passed} из ${total}`)),
    h('div', { className: 'modes' }, Object.entries({ mix: t`По кругу`, ...TASKS }).map(([m, label]) =>
      h('button', { 'aria-pressed': mode === m, onclick: () => setMode(m) }, label))),
    plan.tasks.length > 1 && h('p', { className: 'muted small' }, t`${intro ? t`Знакомство` : TASKS[task]}, круг ${plan.step + 1} из ${plan.tasks.length}`),

    !revealed && task === 'listen'
      ? h('button', { className: 'frame ear', onclick: () => playWord(card) }, icon('sound'), t`Послушать ещё раз`)
      : frame(card, !hideWord && card.word, !hideTranslation && (meaning(card) || t`значения пока нет`), revealed),

    !revealed && (task === 'cards' || task === 'choice') && h('div', { className: 'row' }, soundButtons(card)),
    !revealed && (task === 'type' || task === 'build') && parts && h('p', { className: 'line', lang: 'en' }, parts[0], '_____', parts[2]),
    !revealed && task === 'type' && typeForm(card),
    !revealed && task === 'build' && buildBoard(card),
    !revealed && task === 'cards' && h('button', { className: 'primary', onclick: () => reveal() }, t`Показать значение`),
    options && h('div', { className: 'options' }, options.map((o) => h('button', {
      disabled: revealed,
      className: !revealed ? '' : o === meaning(card) ? 'right' : o === picked ? 'wrong' : '',
      onclick: () => reveal(o === meaning(card), o),
    }, o))),

    revealed && h('div', { className: 'answer' },
      correct === true && h('p', { className: 'right' }, t`Верно!`),
      correct === false && h('p', { className: 'error' }, task === 'type' && picked ? t`Не совсем: у тебя «${picked}»` : t`Скоро спрошу это слово ещё раз`),
      answerDetails(card)),
    revealed && h('div', { className: 'grades' }, gradeButtons(card, correct))));
  if (task === 'type' && !revealed) app.querySelector('.type input').focus();
}

addEventListener('keydown', (e) => {
  if (dialog.open || e.ctrlKey || e.altKey || e.metaKey || /INPUT|TEXTAREA|SELECT/.test(e.target.tagName)) return;
  const press = (selector, i = 0) => app.querySelectorAll(selector)[i]?.click();
  if (app.querySelector('.truth')) {
    if (e.key === 'ArrowLeft') press('.truth button', 0);
    if (e.key === 'ArrowRight') press('.truth button', 1);
  }
  if (!study) return;
  if (study.revealed) return void (/^[1-4]$/.test(e.key) && press('.grades button', e.key - 1));
  if (study.task === 'build') {
    const at = study.letters.findIndex((l) => !l.used && l.ch.toLowerCase() === e.key.toLowerCase());
    if (at >= 0) press('.build .chips button', at);
  } else if (study.options) {
    if (/^[1-4]$/.test(e.key)) press('.options button', e.key - 1);
  } else if (e.key === ' ' && study.task === 'cards') {
    e.preventDefault();
    reveal();
  }
});

// ---------- Games ----------
// Games are practice only: they do not affect the review schedule.
const canPlay = (set) => new Set(translated(inSet(set)).map((c) => meaning(c))).size >= 4;

function gameEnd(title, text, set, again) {
  clearInterval(gameTimer);
  show(h('div', { className: 'study stack' }, h('h1', {}, title), h('p', {}, text),
    h('div', { className: 'row' }, h('button', { className: 'primary big', onclick: again }, t`Ещё раз`), h('a', { className: 'button', href: set ? link('set', set) : '#' }, set ? t`К сету` : t`На главную`))));
}

function matchView(set) {
  if (!canPlay(set)) return void (location.hash = '');
  const pairs = [], seen = new Set();
  for (const c of shuffle(translated(inSet(set)))) {
    if (pairs.length < 6 && !seen.has(meaning(c)) && !seen.has(c.word)) { pairs.push(c); seen.add(meaning(c)).add(c.word); }
  }
  const started = Date.now(), seconds = () => Math.round((Date.now() - started) / 1000);
  const clock = h('span', {}, t`0 с`);
  let first = null, left = pairs.length;
  const pick = (el, card, side) => {
    if (side === 'en') playWord(card);
    if (first?.el === el) { el.removeAttribute('aria-pressed'); first = null; return; }
    if (!first || first.side === side) {
      first?.el.removeAttribute('aria-pressed');
      el.setAttribute('aria-pressed', 'true');
      first = { el, card, side };
      return;
    }
    const other = first.el;
    other.removeAttribute('aria-pressed');
    if (first.card === card) {
      el.disabled = other.disabled = true;
      if (!--left) {
        const time = seconds(), best = Number(localStorage.getItem('best-match')) || Infinity;
        if (time < best) localStorage.setItem('best-match', time);
        gameEnd(t`Все пары найдены`, time < best ? t`${time} с, это твой рекорд.` : t`${time} с. Рекорд: ${best} с.`, set, () => matchView(set));
      }
    } else {
      [el, other].forEach((x) => { x.classList.add('shake'); setTimeout(() => x.classList.remove('shake'), 500); });
    }
    first = null;
  };
  const column = (side, text) => h('div', { lang: side }, shuffle(pairs).map((c) => h('button', { onclick: (e) => pick(e.currentTarget, c, side) }, side === 'en' && pic(c) && h('img', { src: pic(c), alt: '' }), h('span', {}, text(c)))));
  show(h('div', { className: 'study' }, h('h1', {}, t`Найди пары`), h('p', { className: 'muted' }, t`Нажми слово, потом его значение. Время: `, clock),
    h('div', { className: 'match' }, column('en', (c) => c.word), column('ru', (c) => meaning(c)))));
  clearInterval(gameTimer);
  gameTimer = setInterval(() => { clock.textContent = t`${seconds()} с`; }, 1000);
}

function truthView(set) {
  if (!canPlay(set)) return void (location.hash = '');
  const list = translated(inSet(set));
  const end = Date.now() + 60000;
  let score = 0, answered = 0, last = null, note = '';
  const clock = h('span', {}, '60');
  const round = () => {
    const card = shuffle(list.filter((c) => c !== last))[0];
    last = card;
    const wrong = shuffle(list.filter((c) => meaning(c) !== meaning(card)))[0];
    const truth = Math.random() < 0.5;
    const answer = (yes) => {
      answered++;
      if (yes === truth) { score++; note = t`Верно!`; } else note = t`Нет: ${card.word} это ${meaning(card)}`;
      round();
    };
    show(h('div', { className: 'study' }, h('h1', {}, t`Верно или нет?`),
      h('p', { className: 'muted' }, t`Осталось секунд: `, clock, t`. Очки: ${score}`),
      frame(card, card.word, truth ? meaning(card) : meaning(wrong)),
      h('div', { className: 'truth' }, h('button', { className: 'again', onclick: () => answer(false) }, t`← Нет`), h('button', { className: 'good', onclick: () => answer(true) }, t`Да →`)),
      h('p', { role: 'status' }, note)));
  };
  round();
  clearInterval(gameTimer);
  gameTimer = setInterval(() => {
    const left = Math.ceil((end - Date.now()) / 1000);
    clock.textContent = Math.max(0, left);
    if (left > 0) return;
    const best = Number(localStorage.getItem('best-truth')) || 0;
    if (score > best) localStorage.setItem('best-truth', score);
    gameEnd(t`Время вышло`, t`Правильно ${score} из ${answered}. ${score > best ? t`Это твой рекорд!` : t`Рекорд: ${best}.`}`, set, () => truthView(set));
  }, 250);
}
