// Run: node core.test.js
const assert = require('node:assert');
const { parseText, guessColumns, intervals, review, normalize, decodeText, parseReactor, reactorTable, pickFamily, pickPhrasal, pickSounds, mainPos, dayNumber, streaks, gist, EXPLICIT, giphyId } = require('./core.js');

const fieldsOf = (text, isFile) => guessColumns(parseText(text, isFile)).fields;

// Lists and tables
assert.deepEqual(parseText('stubborn - упрямый\ngive up — сдаваться'), [['stubborn', 'упрямый'], ['give up', 'сдаваться']]);
assert.deepEqual(parseText('stubborn\nsquirrel'), [['stubborn'], ['squirrel']]);
assert.deepEqual(parseText('twig\nstubborn\nsquirrel - белка'), [['twig', ''], ['stubborn', ''], ['squirrel', 'белка']]);
assert.deepEqual(parseText('```\n| word | translation |\n|---|---|\n| wrap up | закончить |\n```'), [['word', 'translation'], ['wrap up', 'закончить']]);
assert.deepEqual(parseText('a,"x, ""y""\nz"\nb,c', true), [['a', 'x, "y" z'], ['b', 'c']]);
assert.deepEqual(parseText('word;перевод\r\n"a;b";в\r\n', true), [['word', 'перевод'], ['a;b', 'в']]);

// Column guessing
assert.deepEqual(guessColumns([['Word', 'Translation', 'Example', 'Example translation']]),
  { header: true, fields: ['word', 'translation', 'example', 'exampleTr'] });
const lr = [
  'Word\ten\tWhat a stubborn old man you are\tКакой же ты упрямый старик\tstubborn\tупрямый\t2026-12-01',
  'Word\ten\tLook at that squirrel over there\tПосмотри на ту белку\tsquirrel\tбелка\t2026-12-01',
  'Word\ten\tWe should never give up now\tНам нельзя сейчас сдаваться\tgive up\tсдаваться\t2026-12-02',
].join('\n');
assert.deepEqual(fieldsOf(lr, true), ['', '', 'example', 'exampleTr', 'word', 'translation', '']);
assert.deepEqual(fieldsOf('stubborn\nsquirrel'), ['word']);

// Language Reactor
const head = ['Item key', 'Subtitle', 'Translation', 'Word', 'Lemma', 'Part of speech', 'Word definition', 'Video title'];
assert.deepEqual(reactorTable([head,
  ['WORD|limb|en', 'less than eight limbs', 'меньше восьми конечностей', 'limbs', 'limb', 'Noun', 'конечность', 'Rick and Morty E2 Mortynight Run'],
  ['PHRASE|1', 'That is a hatch.', 'Это люк.', '', '', '', '', '']]), [
  { example: 'less than eight limbs', exampleTr: 'меньше восьми конечностей', form: 'limbs', word: 'limb', pos: 'noun', translation: 'конечность', scene: 'Rick and Morty E2 Mortynight Run', show: 'Rick and Morty' },
  { example: '', exampleTr: '', form: '', word: 'That is a hatch.', pos: '', translation: 'Это люк.', scene: '', show: '' }]);
assert.equal(reactorTable([['word', 'translation']]), null);
const item = {
  word: { text: 'resemble' }, wordTranslationsArr: ['походить на', 'напоминать'],
  audio: { source: 'movie', dataURL: 'data:audio/mpeg;base64,AA' },
  context: { wordIndex: 2, phrase: {
    reference: { title_arr: ['Rick and Morty', 'E3'], startTime_ms: 9000 },
    subtitles: { 0: 'x', 1: 'that resembles him' }, mTranslations: { 1: 'что похож на него' },
    subtitleTokens: { 1: [{}, {}, { pos: 'VERB', form: { text: 'resembles' } }] },
    thumb_prev: { time: 0, dataURL: 'data:image/jpeg;base64,A' }, thumb_next: { time: 10000, dataURL: 'data:image/jpeg;base64,B' },
  } },
};
const [card] = parseReactor(JSON.stringify([item]));
assert.equal(card.frames[0], 'data:image/jpeg;base64,B');
assert.deepEqual([card.word, card.form, card.pos, card.translation, card.example, card.exampleTr, card.show],
  ['resemble', 'resembles', 'verb', 'походить на, напоминать', 'that resembles him', 'что похож на него', 'Rick and Morty']);
assert.equal(parseReactor(JSON.stringify({ word: { text: 'hatch' }, context: null }))[0].word, 'hatch');
assert.throws(() => parseReactor('[oops'), /JSON/);

// Word family and phrasal verbs
const w = (word, tags, f) => ({ word, tags: [...tags.split(' '), 'f:' + f] });
assert.deepEqual(pickFamily('unification', [w('unify', 'v', 1), w('uniform', 'n adj', 9), w('unified', 'adj', 3), w('unifications', 'n', 1), w('unification', 'n', 4)]),
  [{ word: 'unify', pos: 'verb' }, { word: 'unified', pos: 'adjective' }]);
assert.deepEqual(pickFamily('resemble', [w('resemblance', 'n', 5), w('resembling', 'n', 4), w('resembler', 'n', 0.0005), w('resembles', 'v', 6)]), [{ word: 'resemblance', pos: 'noun' }]);
assert.deepEqual(pickPhrasal([w('give in', 'v', 2), w('give up', 'v adj', 18), w('give me', 'v', 99), w('give on', '', 1)]), ['give up', 'give in']);

assert.deepEqual(pickFamily('limb', [w('limber', 'n adj', 1), w('limbic', 'adj', 1), w('limbed', 'adj', 1)]), [{ word: 'limbed', pos: 'adjective' }]);

assert.deepEqual(pickSounds(['File:Hatch.jpg', 'File:En-au-hatch.ogg', 'File:LL-Q1860 (eng)-Vealhurl-hatch.wav', 'File:en-us-hatch.ogg', 'File:De-hatch.ogg']),
  { uk: 'File:LL-Q1860 (eng)-Vealhurl-hatch.wav', us: 'File:en-us-hatch.ogg', any: 'File:En-au-hatch.ogg' });

// Main part of speech
const m = (partOfSpeech, n) => ({ partOfSpeech, definitions: Array(n).fill({}) });
assert.equal(mainPos([m('verb', 2), m('noun', 9)]), 'noun');
assert.equal(mainPos([m('noun', 2), m('adjective', 1), m('noun', 2), m('verb', 4)]), 'noun');
assert.equal(mainPos([]), undefined);

// Photo search
assert.equal(gist('To vomit.'), 'vomit');
assert.equal(gist('A small, tame animal; a pet'), 'small');
assert.equal(gist('To move quickly over the ground.'), '');
assert.equal(gist(undefined), '');
assert.ok(EXPLICIT.test('File:Woman in lingerie.jpg') && !EXPLICIT.test('File:Red doorbell.jpg'));

// GIPHY links
for (const url of ['https://giphy.com/gifs/funny-cat-cZ7rmKfFYOvYI', 'https://giphy.com/gifs/cZ7rmKfFYOvYI', 'https://media1.giphy.com/media/cZ7rmKfFYOvYI/200.gif?cid=1', 'https://media.giphy.com/media/v1.Y2lk/cZ7rmKfFYOvYI/giphy.gif', 'https://i.giphy.com/cZ7rmKfFYOvYI.gif', 'https://giphy.com/embed/cZ7rmKfFYOvYI']) assert.equal(giphyId(url), 'cZ7rmKfFYOvYI');
for (const url of ['funny cat', 'https://giphy.com/search/cat', 'https://evilgiphy.com/gifs/cZ7rmKfFYOvYI', 'https://giphy.com/']) assert.equal(giphyId(url), '');

// Streaks
assert.deepEqual(streaks([], 100), { now: 0, best: 0 });
assert.deepEqual(streaks([100, 99, 98, 90], 100), { now: 3, best: 3 });
assert.deepEqual(streaks([99, 98, 98], 100), { now: 2, best: 2 });
assert.deepEqual(streaks([98, 97, 96], 100), { now: 0, best: 3 });
assert.equal(dayNumber(new Date(2026, 2, 30, 0, 5)) - dayNumber(new Date(2026, 2, 29, 23, 55)), 1);

// Russian Excel encoding
assert.equal(decodeText(new Uint8Array([0xe4, 0xe0]).buffer), 'да');

// Review schedule
const now = new Date(2026, 11, 22, 23, 30);
assert.deepEqual(review({}, 'good', now), { ivl: 2, ease: 2.5, due: new Date(2026, 11, 24).getTime() });
assert.equal(review({ ivl: 10, ease: 2.5 }, 'good', now).ivl, 25);
assert.equal(review({ ivl: 10, ease: 2.5 }, 'again', now).ivl, 0);
assert.equal(review({ ivl: 10, ease: 1.3 }, 'again', now).ease, 1.3);
for (const ivl of [0, 1, 2, 7, 100]) {
  const { again, hard, good, easy } = intervals({ ivl, ease: 1.3 });
  assert.ok(again < hard && hard < good && good < easy && hard > ivl);
}

assert.equal(normalize('To Give  up!'), 'give up');
assert.equal(normalize('don’t'), "don't");
console.log('All checks passed');
