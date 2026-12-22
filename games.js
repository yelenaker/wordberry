// Two more games: falling meanings and a missing word. Like the others, they do not affect the review schedule.

const wordOptions = (card, pool) => shuffle([card.word, ...shuffle([...new Set(pool.map((c) => c.word))].filter((w) => normalize(w) !== normalize(card.word))).slice(0, 3)]);

function rainView(set) {
  if (!canPlay(set)) return void (location.hash = '');
  const list = translated(inSet(set));
  let score = 0, lives = 3, last = null, note = '';
  const round = () => {
    clearInterval(gameTimer);
    if (!lives) {
      const best = Number(localStorage.getItem('best-rain')) || 0;
      if (score > best) localStorage.setItem('best-rain', score);
      return gameEnd(t`Дождь закончился`, t`Поймано слов: ${score}. ${score > best ? t`Это твой рекорд!` : t`Рекорд: ${best}.`}`, set, () => rainView(set));
    }
    const card = shuffle(list.filter((c) => c !== last))[0];
    last = card;
    const time = Math.max(3500, 9000 - score * 300);
    const answer = (word) => {
      if (word === card.word) { score++; note = t`Верно!`; } else { lives--; note = t`${card.word}: ${meaning(card)}`; }
      round();
    };
    // Words with the same meaning would both be right, so only one of them is offered
    const pool = list.filter((c) => meaning(c) !== meaning(card));
    show(h('div', { className: 'study' }, h('h1', {}, t`Дождь слов`),
      h('p', { className: 'muted' }, t`Очки: ${score}. Попыток осталось: ${lives}`),
      h('div', { className: 'sky' }, h('div', { className: 'drop', style: `animation-duration: ${time}ms` }, meaning(card))),
      h('div', { className: 'options', lang: 'en' }, wordOptions(card, pool).map((w) => h('button', { onclick: () => answer(w) }, w))),
      h('p', { role: 'status' }, note)));
    gameTimer = setTimeout(answer, time);
  };
  round();
}

const gapCards = (set) => (new Set(inSet(set).map((c) => c.word)).size < 4 ? [] : inSet(set).filter((c) => c.example && splitExample(c.example, c)));

function gapView(set) {
  const queue = shuffle(gapCards(set)).slice(0, 10), total = queue.length;
  if (!total) return void (location.hash = '');
  let score = 0;
  const round = () => {
    const card = queue.shift();
    if (!card) return gameEnd(t`Все реплики собраны`, t`Правильно ${score} из ${total}.`, set, () => gapView(set));
    const [before, word, after] = splitExample(card.example, card);
    const draw = (picked) => {
      show(h('div', { className: 'study' }, h('h1', {}, t`Пропуск в реплике`),
        h('p', { className: 'muted' }, t`${total - queue.length} из ${total}`),
        h('div', { className: 'frame' },
          pic(card) && h('img', { src: pic(card), alt: '', onerror() { this.remove(); } }),
          h('div', { className: 'subs' }, h('p', { className: 'line', lang: 'en' }, before, picked ? h('mark', {}, word) : h('span', { className: 'gap', 'aria-label': t`пропуск` }), after),
            lang === 'ru' && card.exampleTr && h('p', { className: 'muted' }, card.exampleTr))),
        h('div', { className: 'options', lang: 'en' }, options.map((w) => h('button', {
          disabled: !!picked, className: !picked ? '' : w === card.word ? 'right' : w === picked ? 'wrong' : '',
          onclick: () => { if (w === card.word) score++; playWord(card); draw(w); },
        }, w))),
        picked && h('p', { role: 'status' }, picked === card.word ? t`Верно!` : t`${card.word}: ${meaning(card)}`),
        picked && h('button', { className: 'primary', onclick: round }, t`Дальше`)));
      if (picked) app.querySelector('.study > .primary').focus();
    };
    const options = wordOptions(card, inSet(set));
    draw(null);
  };
  round();
}
