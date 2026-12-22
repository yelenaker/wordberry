<h1 align="center">🍒 Wordberry</h1>

<p align="center">
  Learn English from the shows you watch: flashcards with photos, native audio, spaced repetition and games.
</p>

<p align="center">
  <a href="https://yelenaker.github.io/wordberry/"><b>Open the live site</b></a>
</p>

<p align="center">
  <img src="https://img.shields.io/badge/JavaScript-336269?style=flat-square&logo=javascript&logoColor=white" alt="JavaScript">
  <img src="https://img.shields.io/badge/HTML_%2B_CSS-336269?style=flat-square&logo=html5&logoColor=white" alt="HTML and CSS">
  <img src="https://img.shields.io/badge/Firebase-941D1D?style=flat-square&logo=firebase&logoColor=white" alt="Firebase">
  <img src="https://img.shields.io/badge/GitHub_Pages-0B2224?style=flat-square&logo=github&logoColor=white" alt="GitHub Pages">
</p>

![Wordberry home page](docs/home.jpg)

## Why I made it

I save new words while watching series with [Language Reactor](https://www.languagereactor.com/). I wanted to turn that export into good flashcards without typing anything by hand, so I built Wordberry. It is free and works right in the browser.

## Features

- **Import from anywhere.** Language Reactor (Excel and JSON), CSV, Excel, a pasted list or a ChatGPT answer.
- **Cards that fill themselves in.** Translation, definition, transcription, part of speech, examples, word family, phrasal verbs and a photo that matches the meaning.
- **GIFs for actions.** Show a verb with a GIF from a cartoon, a series or a film.
- **Real voices.** British and American recordings by native speakers, with speech synthesis when no recording exists.
- **Spaced repetition.** Each new word goes through four rounds, then comes back just before you would forget it.
- **Six ways to study.** Mixed rounds, cards, multiple choice, listening, spelling and typing.
- **Four games.** Match pairs, "True or false?", word rain and fill the gap in a line from the show.
- **A new text after every session.** Gemini writes a short story with the words you have just studied. Each word is underlined, and you can translate the text and get it checked.
- **Streak and statistics.** Days in a row, learned words and a review of the hardest ones.
- **Share a set by link.** A friend opens the link and adds the words with their own progress.
- **Works like an app.** Install it on a phone and study offline.
- **Your progress everywhere.** Sign in with Google to sync words between devices. Without an account, everything stays in your browser.
- **Two languages.** The interface works in English and Russian, and meanings can be shown as a Russian translation or an English definition.

## Screenshots

| Study session | Match pairs |
| :---: | :---: |
| ![A study card with a photo, a word and its definition](docs/study.jpg) | ![The match pairs game](docs/match.jpg) |
| **A set of words** | **On a phone** |
| ![A list of words with photos and transcription](docs/set.jpg) | <img src="docs/mobile.jpg" alt="Wordberry on a phone" width="240"> |

## How it works

Wordberry is written in plain JavaScript, with no framework, no build step and no installed packages.

| Part | Solution |
| --- | --- |
| Storage | IndexedDB in the browser, so cards work before you sign in |
| Sync | Firebase Authentication and Cloud Firestore, where the latest edit wins |
| Privacy | [Firestore rules](firestore.rules) let each user read and write only their own cards |
| Excel import | A small built-in `.xlsx` reader instead of a library |
| Review schedule | A simplified SM-2 algorithm |
| Word data | Free Dictionary API, Wiktionary, Datamuse and MyMemory |
| Photos and GIFs | Wikipedia and Wikimedia Commons, plus optional Pexels and GIPHY |
| Daily text | Gemini API through a small [Google Apps Script](server/keys.gs) that hides the keys and answers only invited accounts |
| Shared sets | Compressed into the link itself, so no server is involved |
| Offline mode | A service worker that always tries the network first |

<details>
<summary><b>Project structure</b></summary>

```
index.html          page markup and icons
style.css           design
core.js             import, review schedule and word logic
core.test.js        tests for core.js
app.js              storage, word lookup and main screens
study.js            study sessions and the first two games
games.js            word rain and fill the gap
stats.js            streak and statistics
story.js            text with recent words and its translation
share.js            sets shared by link
sw.js               offline mode
sync.js             Google sign-in and sync
i18n.js             English interface
firebase-config.js  public Firebase settings
firestore.rules     database access rules
server/keys.gs      keeps the Gemini and Pexels keys secret
```

</details>

## Run it locally

```bash
git clone https://github.com/yelenaker/wordberry.git
cd wordberry
python -m http.server 8765
```

Then open http://localhost:8765. Run the tests with `node core.test.js`.

## Author

Made by [yelenaker](https://github.com/yelenaker).

<sub>Photos in the screenshots come from Wikipedia.</sub>
