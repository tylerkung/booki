import assert from 'node:assert/strict';
import test from 'node:test';

import { absentEventAction, NO_ODDS_RETIRE_MS } from './absent_events.ts';

const NOW = Date.parse('2026-12-07T16:00:00Z');
const LATER = NOW + 24 * 60 * 60 * 1000;

function decide(over: Record<string, unknown>) {
  return absentEventAction({
    sportKey: 'basketball_nba',
    successfulSports: new Set(['basketball_nba']),
    externalId: 'evt-1',
    fetchedExternalIds: new Set(),
    status: 'scheduled',
    awayTeam: 'Philadelphia 76ers',
    startTimeMs: LATER,
    nowMs: NOW,
    noOddsSince: new Date(NOW - NO_ODDS_RETIRE_MS - 60_000).toISOString(),
    ...over,
  });
}

test('a failed sport fetch is unknown, not missing', () => {
  assert.equal(decide({ successfulSports: new Set() }), 'skip');
  assert.equal(decide({ sportKey: null, successfulSports: new Set(['basketball_nba']) }), 'skip');
  assert.equal(
    decide({ successfulSports: new Set(['americanfootball_nfl']) }),
    'skip',
  );
});

test('a sport that fetched successfully can be marked and then retired', () => {
  assert.equal(decide({ noOddsSince: null }), 'mark');
  assert.equal(
    decide({ noOddsSince: new Date(NOW - 60 * 60 * 1000).toISOString() }),
    'skip',
  );
  assert.equal(decide({}), 'retire');
});

test('an event that comes back is present, even if it was previously absent', () => {
  assert.equal(decide({ fetchedExternalIds: new Set(['evt-1']) }), 'present');
});

test('finals, outrights and games already started are left alone', () => {
  assert.equal(decide({ status: 'final', noOddsSince: null }), 'skip');
  assert.equal(decide({ status: 'canceled', noOddsSince: null }), 'skip');
  assert.equal(decide({ awayTeam: 'Outright', noOddsSince: null }), 'skip');
  assert.equal(decide({ startTimeMs: NOW - 1, noOddsSince: null }), 'skip');
});
