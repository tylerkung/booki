import assert from 'node:assert/strict';
import test from 'node:test';

import { implausibleFinalScore, LOW_SCORE_ACCEPT_AFTER_MS } from './score_sanity.ts';

const START = Date.parse('2026-12-05T00:10:00Z');

test('a fresh sub-40 basketball score is not a final', () => {
  const out = implausibleFinalScore('Basketball', 22, 21, START, START + 30 * 60 * 1000);
  assert.equal(typeof out, 'string');
});

test('the same score is accepted six hours after tip', () => {
  const out = implausibleFinalScore(
    'basketball',
    22,
    21,
    new Date(START).toISOString(),
    START + LOW_SCORE_ACCEPT_AFTER_MS,
  );
  assert.equal(out, null);
});

test('a normal basketball final is accepted immediately', () => {
  assert.equal(implausibleFinalScore('Basketball', 107, 98, START, START + 2 * 60 * 60 * 1000), null);
});
