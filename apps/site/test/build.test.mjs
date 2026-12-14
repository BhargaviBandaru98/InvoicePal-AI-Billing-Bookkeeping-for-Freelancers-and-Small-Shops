// Checks the built site (run `npm run build` first): every page exists in every language,
// carries the right lang attribute, and links to its translated twins.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';

const dist = new URL('../dist/', import.meta.url);
const read = (file) => readFileSync(new URL(file, dist), 'utf8');

const pages = {
  en: ['index.html', 'privacy.html', 'terms.html'],
  hi: ['hi.html', 'hi/privacy.html', 'hi/terms.html'],
  te: ['te.html', 'te/privacy.html', 'te/terms.html'],
};

for (const [lang, files] of Object.entries(pages)) {
  for (const file of files) {
    test(`${file} is built in ${lang}`, () => {
      const html = read(file);
      assert.match(html, new RegExp(`<html lang="${lang}"`));
      for (const l of ['en', 'hi', 'te']) assert.match(html, new RegExp(`hreflang="${l}"`));
      assert.doesNotMatch(html, /undefined/);
    });
  }
}

test('home pages are translated', () => {
  assert.match(read('index.html'), /Speak the bill\./);
  assert.match(read('hi.html'), /बिल बोलिए।/);
  assert.match(read('te.html'), /బిల్లు చెప్పండి\./);
});

test('home page promises one-tap reminders, not automatic ones (decision D5)', () => {
  assert.doesNotMatch(read('index.html'), /go out on their own and stop/);
  assert.match(read('index.html'), /send it with one tap/);
});

test('404 page exists and offers home in all three languages', () => {
  const html = read('404.html');
  assert.match(html, /Page not found/);
  assert.match(html, /href="\/hi"/);
  assert.match(html, /href="\/te"/);
});
