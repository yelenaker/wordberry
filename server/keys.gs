// Google Apps Script web app that keeps the Gemini and Pexels keys secret: only the answers go back to the site.
// Script properties: GEMINI_KEY, PEXELS_KEY, and ALLOWED with the emails that may use it, separated by commas or spaces.
// Deploy as a web app: execute as "Me", access "Anyone". The script itself checks who is asking.
const FIREBASE_KEY = 'AIzaSyAnLDKNwMwjpudWIoeiqRZNAIFozIM4Z24'; // public, the same as in firebase-config.js
const MODEL = 'gemini-3.5-flash-lite';

function doPost(e) {
  let result;
  try { result = answer(JSON.parse(e.postData.contents)); } catch (err) { console.error(err); result = { error: 'failed' }; }
  return ContentService.createTextOutput(JSON.stringify(result)).setMimeType(ContentService.MimeType.JSON);
}

function answer({ token, prompt, photos }) {
  const settings = PropertiesService.getScriptProperties();
  if (typeof token !== 'string') return { error: 'failed' };

  // Google confirms that the sign-in token is real and tells whose it is
  const who = post('https://identitytoolkit.googleapis.com/v1/accounts:lookup?key=' + FIREBASE_KEY, { idToken: token });
  const user = who.code === 200 && who.body.users && who.body.users[0];
  const allowed = (settings.getProperty('ALLOWED') || '').toLowerCase().split(/[\s,;]+/).filter(Boolean);
  if (!user || !user.emailVerified || !allowed.includes(String(user.email).toLowerCase())) return { error: 'denied' };

  if (photos) {
    const key = settings.getProperty('PEXELS_KEY');
    if (!key) return { error: 'none' };
    const query = ['query', 'per_page', 'page'].map((k) => k + '=' + encodeURIComponent(photos[k])).join('&');
    const found = read(UrlFetchApp.fetch('https://api.pexels.com/v1/search?orientation=landscape&' + query, { headers: { Authorization: key }, muteHttpExceptions: true }));
    if (found.code !== 200) return { error: found.code === 401 ? 'key' : 'limit' };
    return { photos: found.body.photos.map((p) => p.src.large) };
  }

  if (typeof prompt !== 'string' || prompt.length > 12000) return { error: 'failed' };
  const reply = post('https://generativelanguage.googleapis.com/v1beta/models/' + MODEL + ':generateContent',
    { contents: [{ parts: [{ text: prompt }] }] }, { 'x-goog-api-key': settings.getProperty('GEMINI_KEY') || '' });
  if (reply.code === 429) return { error: 'limit' };
  if ([400, 401, 403].includes(reply.code)) return { error: 'key' };
  const parts = reply.code === 200 && reply.body.candidates && reply.body.candidates[0].content && reply.body.candidates[0].content.parts;
  const text = (parts || []).map((p) => p.text || '').join('').trim();
  return text ? { text } : { error: 'failed' };
}

function post(url, data, headers) {
  return read(UrlFetchApp.fetch(url, { method: 'post', contentType: 'application/json', payload: JSON.stringify(data), headers: headers || {}, muteHttpExceptions: true }));
}

function read(r) {
  let body = {};
  try { body = JSON.parse(r.getContentText()); } catch (err) { /* the status code is enough */ }
  return { code: r.getResponseCode(), body };
}
