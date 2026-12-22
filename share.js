// A set travels inside the link itself, so nothing is stored on a server and no account is needed.
const MAX_LINK = 3500; // messengers cut longer links

async function pack(data) {
  const stream = new Blob([JSON.stringify(data)]).stream().pipeThrough(new CompressionStream('deflate-raw'));
  const bytes = new Uint8Array(await new Response(stream).arrayBuffer());
  return btoa(Array.from(bytes, (b) => String.fromCharCode(b)).join('')).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}
async function unpack(text) {
  const bytes = Uint8Array.from(atob(text.replace(/-/g, '+').replace(/_/g, '/')), (c) => c.charCodeAt(0));
  return JSON.parse(await new Response(new Blob([bytes]).stream().pipeThrough(new DecompressionStream('deflate-raw'))).text());
}

async function shareSet(set) {
  if (!location.protocol.startsWith('http')) return toast(t`Делиться можно только с сайта в интернете.`);
  const list = inSet(set);
  let url;
  // Long sets lose the examples first, the words and translations always stay
  for (const keys of [['word', 'translation', 'example', 'exampleTr'], ['word', 'translation', 'example'], ['word', 'translation']]) {
    url = location.origin + location.pathname + '#/share/' + await pack([set, ...list.map((c) => keys.map((k) => c[k] || ''))]);
    if (url.length <= MAX_LINK) break;
  }
  if (url.length > MAX_LINK) return toast(t`Сет слишком большой для ссылки. Раздели его на части через «Составить сет».`);
  if (matchMedia('(pointer: coarse)').matches && navigator.share) return navigator.share({ title: set, url }).catch(() => {});
  try { await navigator.clipboard.writeText(url); toast(t`Ссылка скопирована. Отправь её другу.`); } catch { ask(t`Скопируй ссылку`, t`Готово`, url); }
}

async function sharedView(data) {
  try {
    const [name, ...rows] = await unpack(data);
    const text = (v) => (typeof v === 'string' ? v : '');
    const list = rows.map(([word, translation, example, exampleTr]) => ({ word: text(word), translation: text(translation), example: text(example), exampleTr: text(exampleTr) })).filter((c) => c.word);
    if (!list.length) throw new Error();
    importView(text(name).slice(0, 80), list);
  } catch {
    show(h('div', { className: 'stack' }, h('h1', {}, t`Ссылка не открылась`), h('p', {}, t`Скорее всего, она скопирована не целиком. Попроси прислать её ещё раз.`),
      h('a', { className: 'button', href: '#' }, t`На главную`)));
  }
}
