import test from 'node:test';
import assert from 'node:assert/strict';
import { canonicalUrl, normalizeVideoId } from '../lib/youtube.js';

const ID = 'dQw4w9WgXcQ';

test('watch URLs keep one id across timestamps and tracking parameters', () => {
  const a = normalizeVideoId(`https://www.youtube.com/watch?v=${ID}`);
  const b = normalizeVideoId(`https://www.youtube.com/watch?v=${ID}&t=90s&si=abc`);
  const c = normalizeVideoId(`https://m.youtube.com/watch?si=xyz&v=${ID}&list=PL123`);
  assert.equal(a, ID);
  assert.equal(b, a);
  assert.equal(c, a);
});

test('short links and watch pages on other YouTube paths share the id', () => {
  assert.equal(normalizeVideoId(`https://youtu.be/${ID}?t=5`), ID);
  assert.equal(normalizeVideoId(`https://www.youtube.com/shorts/${ID}`), ID);
  assert.equal(normalizeVideoId(`https://www.youtube.com/embed/${ID}`), ID);
  assert.equal(normalizeVideoId(`https://www.youtube.com/live/${ID}`), ID);
});

test('non-video and non-YouTube URLs are not study videos', () => {
  assert.equal(normalizeVideoId('https://www.youtube.com/'), null);
  assert.equal(normalizeVideoId('https://www.youtube.com/results?search_query=math'), null);
  assert.equal(normalizeVideoId('https://example.com/watch?v=' + ID), null);
  assert.equal(normalizeVideoId('javascript:alert(1)'), null);
  assert.equal(normalizeVideoId(''), null);
});

test('canonical URL is the same local URL the extension restores', () => {
  assert.equal(canonicalUrl(ID), `https://www.youtube.com/watch?v=${ID}`);
  assert.equal(normalizeVideoId(canonicalUrl(ID)), ID);
});
