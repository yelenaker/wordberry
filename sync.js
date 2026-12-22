// Google sign-in and card sync between devices (Firebase: Auth + Firestore).
// Each card is stored as one JSON string, so Firestore does not index frames and audio separately.
const SDK = 'https://www.gstatic.com/firebasejs/13.5.1/';
let cloud = null; // { fs, db, uid }
let syncing = null, pushTimer;
let sharedKey = { gemini: '', friends: [] }; // the Gemini key from the cloud: own or shared by a friend

const account = document.getElementById('account');
account.onclick = () => toast(location.protocol.startsWith('http') ? t`Вход ещё не подключён: сайту нужен твой проект Firebase.` : t`Войти можно только на сайте в интернете, а не в файле на компьютере.`);

function drawAccount(who, signIn, signOut) {
  account.replaceChildren(...(who
    ? [who.photoURL && h('img', { src: who.photoURL, alt: '', referrerPolicy: 'no-referrer' }), h('span', {}, who.displayName || t`Мой аккаунт`, h('small', {}, who.email))].filter(Boolean)
    : [icon('user'), h('span', {}, t`Войти через Google`)]));
  account.onclick = who ? () => {
    dialog.onpaste = null;
    dialog.replaceChildren(h('div', { className: 'stack' }, h('h2', {}, t`Мой аккаунт`),
      h('p', {}, h('strong', {}, who.displayName || ''), h('br'), who.email),
      h('p', { className: 'muted' }, t`Здесь ${wordsCount(cards.size)}. Слова и прогресс сохраняются в аккаунте автоматически.`),
      h('div', { className: 'row' }, h('button', { className: 'primary', onclick: () => dialog.close() }, t`Закрыть`),
        h('button', { onclick: async () => { dialog.close(); await syncNow(); signOut(); } }, t`Выйти`))));
    dialog.showModal();
  } : signIn;
}

// Each account has its own database in the browser, so two people's words never mix.
// The first account to sign in keeps the words added before it. true: the database changed and the page reloads.
function switchDb(uid) {
  const owner = localStorage.getItem('owner') || uid;
  localStorage.setItem('owner', owner);
  const name = owner === uid ? 'flashcards' : 'flashcards-' + uid;
  if (name === (localStorage.getItem('db') || 'flashcards')) return false;
  localStorage.setItem('db', name);
  location.reload();
  return true;
}

async function startSync() {
  if (!FIREBASE || !location.protocol.startsWith('http')) return;
  try {
    const [{ initializeApp }, auth, fs] = await Promise.all(['app', 'auth', 'firestore'].map((m) => import(`${SDK}firebase-${m}.js`)));
    const fb = initializeApp(FIREBASE), user = auth.getAuth(fb);
    auth.onAuthStateChanged(user, (who) => {
      if (who && switchDb(who.uid)) return;
      cloud = who && { fs, db: fs.getFirestore(fb), uid: who.uid, email: who.email };
      sharedKey = { gemini: '', friends: [] };
      drawAccount(who, () => auth.signInWithPopup(user, new auth.GoogleAuthProvider()).catch((e) => {
        if (!/popup-closed|cancelled/.test(e.code)) toast(t`Не получилось войти. Разреши всплывающее окно и попробуй ещё раз.`);
      }), () => auth.signOut(user));
      if (who) { syncNow(); loadKey(); }
    });
  } catch {
    toast(t`Нет связи с облаком. Слова сохраняются в этом браузере и отправятся позже.`);
  }
}

// shared/{uid} holds the owner's key and the emails that may read it, see firestore.rules
async function loadKey() {
  const { fs, db: remote, uid, email } = cloud;
  try {
    const own = await fs.getDoc(fs.doc(remote, 'shared', uid));
    const found = own.exists() ? own : (await fs.getDocs(fs.query(fs.collection(remote, 'shared'), fs.where('friends', 'array-contains', email), fs.limit(1)))).docs[0];
    if (!found || cloud?.uid !== uid) return;
    sharedKey = { gemini: found.data().gemini, friends: own.exists() ? found.data().friends : [] };
    document.getElementById('story')?.replaceWith(storyCard());
  } catch { /* without a shared key the site works as before */ }
}
async function shareKey(gemini, friends) {
  const { fs, db: remote, uid } = cloud, ref = fs.doc(remote, 'shared', uid);
  try {
    await (gemini ? fs.setDoc(ref, { gemini, friends }) : fs.deleteDoc(ref));
    sharedKey = { gemini, friends };
    toast(friends.length && gemini ? t`Готово. Друзьям ключ придёт, когда они войдут через Google.` : t`Готово.`);
  } catch { toast(t`Ключ сохранён только в этом браузере: облако его не приняло.`); }
}

function pushSoon() {
  if (!cloud) return;
  clearTimeout(pushTimer);
  pushTimer = setTimeout(syncNow, 3000);
}
addEventListener('online', pushSoon);
document.addEventListener('visibilitychange', () => cloud && syncNow());

// Two runs in a row must not interfere with each other
function syncNow() {
  syncing = (syncing || Promise.resolve()).then(sync).catch(() => toast(t`Не удалось сохранить в облако. Слова целы в этом браузере, попробую позже.`));
  return syncing;
}

async function sync() {
  if (!cloud) return;
  const { fs, db: remote, uid } = cloud;
  const all = fs.collection(remote, 'users', uid, 'cards');
  const seenKey = 'synced-' + uid;

  // 1. Pull what changed on other devices
  const seen = Number(localStorage.getItem(seenKey)) || 0;
  const news = await fs.getDocs(fs.query(all, fs.where('synced', '>', fs.Timestamp.fromMillis(seen))));
  const local = new Map((await request(db.transaction('cards').objectStore('cards').getAll())).map((c) => [c.id, c]));
  const fresh = [];
  let latest = seen;
  for (const d of news.docs) {
    const card = JSON.parse(d.data().card), mine = local.get(card.id);
    latest = Math.max(latest, d.data().synced.toMillis());
    if (!mine || card.updated > mine.updated) fresh.push(card);
  }
  if (fresh.length) {
    await write((store) => fresh.forEach((c) => store.put(c)));
    for (const c of fresh) {
      if (c.deleted) cards.delete(c.id);
      // Keep the same card object: an open study session refers to it
      else cards.set(c.id, Object.assign(cards.get(c.id) || {}, c, { dirty: false }));
    }
    if (!study && !dialog.open && !/^#\/(import|match|truth|rain|gap|test|share|compose)/.test(location.hash)) route();
  }

  // 2. Push local changes. Batches are small: cards hold frames and audio, and a request is limited to 10 MB
  const dirty = (await request(db.transaction('cards').objectStore('cards').getAll())).filter((c) => c.dirty);
  for (let i = 0; i < dirty.length; i += 20) {
    const part = dirty.slice(i, i + 20), batch = fs.writeBatch(remote);
    part.forEach((c) => batch.set(fs.doc(all, c.id), { card: JSON.stringify({ ...c, dirty: false }), synced: fs.serverTimestamp() }));
    await batch.commit();
    const sent = part.filter((c) => { const now = cards.get(c.id); return c.deleted || (now && now.updated === c.updated); });
    await write((store) => sent.forEach((c) => store.put({ ...c, dirty: false })));
    sent.forEach((c) => { const now = cards.get(c.id); if (now) now.dirty = false; });
  }
  localStorage.setItem(seenKey, latest);
}
