// Streak and progress. Each card keeps the days it was studied, so the history syncs together with the words.
// shortcut: deleting a word deletes its days too, keep a separate day log if that starts to matter
const studyDays = () => new Set(inSet().flatMap((c) => c.log || []));
const hardCards = () => inSet().filter((c) => c.fails > 1 && !(c.ivl >= 21)).sort((a, b) => b.fails - a.fails).slice(0, 20);
const dayDate = (n) => new Date(n * 864e5).toLocaleDateString(uiLang, { timeZone: 'UTC', day: 'numeric', month: 'long' });
const weekday = (n) => new Date(n * 864e5).toLocaleDateString(uiLang, { timeZone: 'UTC', weekday: 'short' });
const dots = (days, from, count) => Array.from({ length: count }, (_, i) => from + i).map((d) =>
  h('span', { className: 'dot' + (days.has(d) ? ' on' : '') + (d === dayNumber() ? ' today' : ''), title: dayDate(d) }, count > 7 ? '' : weekday(d)));

function weekStrip() {
  const days = studyDays(), { now } = streaks(days);
  return h('a', { className: 'week', href: '#/stats' },
    h('strong', {}, now ? t`${daysCount(now)} подряд` : t`Начни серию сегодня`),
    h('span', { className: 'dots', 'aria-hidden': 'true' }, dots(days, dayNumber() - 6, 7)),
    h('span', { className: 'more' }, t`Статистика`));
}

function statsView() {
  const all = inSet(), days = studyDays(), { now, best } = streaks(days), hard = hardCards();
  const fact = (value, label) => h('div', {}, h('strong', {}, value), label);
  show(h('div', { className: 'stack' }, h('h1', {}, t`Статистика`),
    h('div', { className: 'facts' },
      fact(now, t`текущая серия`), fact(best, t`лучшая серия`), fact(all.length, t`всего слов`),
      fact(all.filter((c) => c.due).length, t`начато`), fact(all.filter((c) => c.ivl >= 21).length, t`выучено`)),
    h('h2', {}, t`Последние 5 недель`),
    h('div', { className: 'dots month', role: 'img', 'aria-label': t`Занятий за 5 недель: ${daysCount([...days].filter((d) => d > dayNumber() - 35).length)}` }, dots(days, dayNumber() - 34, 35)),
    h('h2', {}, t`Трудные слова`),
    hard.length ? h('a', { className: 'button primary', href: '#/hard' }, t`Повторить трудные: ${hard.length}`) : h('p', { className: 'muted' }, t`Пока нет. Сюда попадут слова, которые ты забудешь хотя бы дважды.`),
    h('div', { className: 'words' }, hard.map(wordRow))));
}
