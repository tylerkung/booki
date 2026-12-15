import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';

import { decideParlay } from './parlay_settle.ts';
import { settlementAmount } from './settlement_math.ts';
import {
  FLAG_COPY,
  GRADED_PICKS_SQL,
  GRADED_SPORTS_SQL,
  UNGRADED_PAST_FINAL_COUNT_SQL,
  UNGRADED_PAST_FINAL_SQL,
  classifyTicket,
  fetchGradedAdmin,
  parseGradedFilters,
  toCents,
  ungradedReasons,
  type SqlQuery,
} from './graded_picks.ts';

const NOW = new Date('2026-12-15T18:00:00Z');

function leg(over: Record<string, unknown> = {}) {
  return {
    id: '00000000-0000-4000-8000-000000000001',
    event_id: '00000000-0000-4000-8000-0000000000aa',
    market: 'moneyline',
    side: 'Lakers',
    odds: -110,
    stake: 10,
    status: 'settled',
    grade_result: 'win',
    prop_line: null,
    stat_key: null,
    sport: 'Basketball',
    league: 'NBA',
    away_team: 'Celtics',
    home_team: 'Lakers',
    event_status: 'final',
    away_score: 100,
    home_score: 110,
    start_time: '2026-12-14T00:00:00Z',
    created_at: '2026-12-14T01:00:00Z',
    updated_at: '2026-12-15T02:00:00Z',
    ...over,
  };
}

function ticket(over: Record<string, unknown> = {}, legs = [leg()]) {
  return {
    ticket_id: '00000000-0000-4000-8000-000000000010',
    is_parlay: false,
    declared_legs: 1,
    leg_count: legs.length,
    stake: legs[0].stake,
    updated_at: '2026-12-15T02:00:00Z',
    legs,
    ledger: [],
    organizer_id: '00000000-0000-4000-8000-0000000000b1',
    organizer_name: 'House',
    organizer_email: 'house@bookisports.com',
    player_id: '00000000-0000-4000-8000-0000000000c1',
    player_name: 'Ada',
    player_email: 'ada@bookisports.com',
    ...over,
  };
}

function settlement(amount: number, at = '2026-12-15T03:00:00Z', id = '00000000-0000-4000-8000-0000000000d1') {
  return {
    id,
    bet_id: '00000000-0000-4000-8000-000000000001',
    amount,
    type: 'settlement',
    description: 'Bet won',
    created_at: at,
  };
}

test('single payout matches settlementAmount, rounded to the ledger cent', () => {
  for (const result of ['win', 'loss', 'push', 'void'] as const) {
    const row = ticket({ ledger: [settlement(0)] }, [leg({ grade_result: result, odds: -124, stake: 5 })]);
    const expected = toCents(settlementAmount(result, 5, -124));
    row.ledger = [settlement(expected / 100)];
    const classified = classifyTicket(row);
    assert.ok(classified);
    assert.equal(classified.view.result, result);
    assert.equal(toCents(classified.view.payout ?? NaN), expected);
    assert.equal(classified.view.flags.length, 0, result);
  }
});

test('a settled win with no ledger row is a payout mismatch; a graded win is not', () => {
  const settled = classifyTicket(ticket({}, [leg({ status: 'settled', grade_result: 'win' })]));
  assert.ok(settled?.view.flags.some((f) => f.code === 'payout_mismatch'));

  const graded = classifyTicket(ticket({}, [leg({ status: 'graded', grade_result: 'win' })]));
  assert.equal(graded?.view.flags.some((f) => f.code === 'payout_mismatch'), false);

  const push = classifyTicket(ticket({}, [leg({ status: 'settled', grade_result: 'push', odds: -110 })]));
  assert.equal(push?.view.flags.some((f) => f.code === 'payout_mismatch'), false);
});

test('posted ledger that disagrees with the grade is flagged, and a match is not', () => {
  const expected = toCents(settlementAmount('loss', 10, -110)) / 100;
  const wrong = classifyTicket(ticket({ ledger: [settlement(expected + 1)] }, [
    leg({ grade_result: 'loss' }),
  ]));
  assert.ok(wrong?.view.flags.some((f) => f.code === 'payout_mismatch'));

  const right = classifyTicket(ticket({ ledger: [settlement(expected)] }, [
    leg({ grade_result: 'loss' }),
  ]));
  assert.equal(right?.view.flags.length, 0);
});

test('two active settlements flag a duplicate; a reversal brings the count back to one', () => {
  const amount = toCents(settlementAmount('win', 10, -110)) / 100;
  const dup = classifyTicket(ticket({
    ledger: [
      settlement(amount, '2026-12-15T03:00:00Z', '00000000-0000-4000-8000-0000000000d1'),
      settlement(amount, '2026-12-15T04:00:00Z', '00000000-0000-4000-8000-0000000000d2'),
    ],
  }));
  assert.ok(dup?.view.flags.some((f) => f.code === 'duplicate_ledger'));
  assert.equal(dup?.view.flags.some((f) => f.code === 'payout_mismatch'), false);
  assert.equal(dup?.view.posted_amount, amount);

  const reversed = classifyTicket(ticket({
    ledger: [
      settlement(amount, '2026-12-15T03:00:00Z', '00000000-0000-4000-8000-0000000000d1'),
      { ...settlement(amount, '2026-12-15T05:00:00Z', '00000000-0000-4000-8000-0000000000d3'), type: 'reversal' },
      settlement(amount, '2026-12-15T06:00:00Z', '00000000-0000-4000-8000-0000000000d2'),
    ],
  }));
  assert.equal(reversed?.view.flags.some((f) => f.code === 'duplicate_ledger'), false);
  assert.equal(reversed?.view.graded_at, '2026-12-15T06:00:00.000Z');
});

test('a parlay that already lost flags legs that never received a result', () => {
  const legs = [
    leg({ id: '00000000-0000-4000-8000-000000000001', grade_result: 'loss', status: 'settled' }),
    leg({
      id: '00000000-0000-4000-8000-000000000002',
      grade_result: null,
      status: 'settled',
      side: 'Over 220.5',
      market: 'total',
      event_id: '00000000-0000-4000-8000-0000000000ab',
    }),
  ];
  const amount = 10;
  const row = ticket({
    is_parlay: true,
    declared_legs: 2,
    ledger: [settlement(amount)],
  }, legs);
  const classified = classifyTicket(row);
  assert.equal(classified?.view.kind, 'parlay');
  assert.equal(classified?.view.result, 'loss');
  assert.equal(classified?.view.payout, amount);
  assert.equal(classified?.view.event_label, '2 games');
  assert.ok(classified?.view.flags.some((f) => f.code === 'legs_missing_results'));
  assert.equal(classified?.view.flags.some((f) => f.code === 'missing_legs'), false);
  assert.equal(classified?.view.legs[1].missing_result, true);
  const decision = decideParlay(10, legs.map((item) => ({
    status: String(item.status),
    grade_result: item.grade_result as string | null,
    odds: Number(item.odds),
  })));
  assert.equal(decision.outcome, 'loss');
});

test('a parlay whose row count does not match parlay_legs is missing legs', () => {
  const classified = classifyTicket(ticket({
    is_parlay: true,
    declared_legs: 3,
    ledger: [settlement(10)],
  }, [
    leg({ grade_result: 'loss' }),
    leg({ id: '00000000-0000-4000-8000-000000000002', grade_result: 'win' }),
  ]));
  assert.ok(classified?.view.flags.some((f) => f.code === 'missing_legs'));
});

test('all-push parlay is a push; a void mixed with a push is a void', () => {
  const push = classifyTicket(ticket({ is_parlay: true, declared_legs: 2 }, [
    leg({ grade_result: 'push', status: 'settled' }),
    leg({ id: '00000000-0000-4000-8000-000000000002', grade_result: 'push', status: 'settled' }),
  ]));
  assert.equal(push?.view.result, 'push');
  assert.equal(push?.view.payout, 0);

  const mixed = classifyTicket(ticket({ is_parlay: true, declared_legs: 2 }, [
    leg({ grade_result: 'push', status: 'settled' }),
    leg({ id: '00000000-0000-4000-8000-000000000002', grade_result: 'void', status: 'void' }),
  ]));
  assert.equal(mixed?.view.result, 'void');
  assert.equal(mixed?.view.payout, 0);
});

test('ungraded-past-final reasons follow the event, not a guess', () => {
  assert.deepEqual(ungradedReasons({
    market: 'moneyline', stat_key: null, away_team: 'Celtics', home_score: null, away_score: null,
  }), ['final_without_score']);
  assert.deepEqual(ungradedReasons({
    market: 'outright', stat_key: null, away_team: 'Outright', home_score: null, away_score: null,
  }), ['outright', 'final_without_score']);
  assert.deepEqual(ungradedReasons({
    market: 'player_prop', stat_key: 'player_points', away_team: 'Celtics', home_score: 1, away_score: 2,
  }), ['player_prop']);
  assert.deepEqual(ungradedReasons({
    market: 'spread', stat_key: null, away_team: 'Celtics', home_score: 1, away_score: 2,
  }), ['awaiting_grade']);
});

test('filters are an allowlist plus bound values, never SQL text', () => {
  const nasty = "Basketball'; DROP TABLE bets;--";
  const filters = parseGradedFilters({
    include_test: false,
    sport: nasty,
    result: 'win',
    kind: 'parlay',
    bookie_id: 'F3AD0FA1-0000-4000-8000-000000000099',
    from: '2026-12-01',
    to: '2026-12-15',
    flags_only: true,
    page: 2,
  });
  assert.equal(filters.sport, nasty);
  assert.equal(filters.bookieId, 'f3ad0fa1-0000-4000-8000-000000000099');
  assert.equal(filters.to, '2026-12-16T00:00:00.000Z');
  assert.equal(GRADED_PICKS_SQL.includes(nasty), false);
  assert.equal(GRADED_PICKS_SQL.includes('${'), false);
  assert.match(GRADED_PICKS_SQL, /\$1::boolean/);
  assert.match(GRADED_PICKS_SQL, /\$4::text/);
  assert.equal((GRADED_PICKS_SQL.match(/@example\\.com\$'/g) || []).length, 4);
  for (const sql of [GRADED_PICKS_SQL, UNGRADED_PAST_FINAL_SQL, UNGRADED_PAST_FINAL_COUNT_SQL, GRADED_SPORTS_SQL]) {
    assert.equal(sql.includes('${'), false);
    assert.equal(/\b(insert|update|delete|drop|alter|truncate)\b/i.test(sql), false);
  }
  assert.throws(() => parseGradedFilters({ result: 'won' }), /win, loss, push, or void/);
  assert.throws(() => parseGradedFilters({ kind: 'both' }), /single or parlay/);
  assert.throws(() => parseGradedFilters({ kind: 'single; drop table bets' }), /not a valid filter/);
  assert.throws(() => parseGradedFilters({ bookie_id: 'not-a-uuid' }), /group id/);
  assert.throws(() => parseGradedFilters({ from: '2026-13-01' }), /YYYY-MM-DD/);
  assert.throws(() => parseGradedFilters({ from: '2026-12-20', to: '2026-12-01' }), /after to/);
});

test('summary windows ignore the date box; the list and W/L counts do not', async () => {
  const calls: Array<{ sql: string; args: readonly unknown[] }> = [];
  const win = ticket({
    ticket_id: '00000000-0000-4000-8000-000000000011',
    ledger: [settlement(toCents(settlementAmount('win', 10, -110)) / 100, '2026-12-15T12:00:00Z')],
  });
  const older = ticket({
    ticket_id: '00000000-0000-4000-8000-000000000012',
    ledger: [settlement(10, '2026-12-01T12:00:00Z', '00000000-0000-4000-8000-0000000000d9')],
  }, [leg({ id: '00000000-0000-4000-8000-000000000009', grade_result: 'loss', status: 'settled' })]);
  const query: SqlQuery = async (sql, args) => {
    calls.push({ sql, args });
    if (sql === GRADED_SPORTS_SQL) return [{ sport: 'Basketball' }];
    if (sql === UNGRADED_PAST_FINAL_COUNT_SQL) return [{ count: 2 }];
    if (sql === GRADED_PICKS_SQL) return [win, older];
    return [];
  };
  const body = await fetchGradedAdmin(query, {
    from: '2026-12-10',
    to: '2026-12-15',
    include_test: false,
  }, NOW, 'graded');
  const summary = body.summary as {
    graded_today: number;
    graded_last_7d: number;
    wins: number;
    losses: number;
    ungraded_past_final: number;
    payout: number;
  };
  assert.equal(summary.graded_today, 1);
  assert.equal(summary.graded_last_7d, 1);
  assert.equal(summary.wins, 1);
  assert.equal(summary.losses, 0);
  assert.equal(summary.ungraded_past_final, 2);
  assert.equal(body.total, 1);
  assert.equal(calls[0].sql, GRADED_SPORTS_SQL);
  assert.deepEqual(calls[0].args, [false]);
  assert.equal(calls[1].sql, GRADED_PICKS_SQL);
  assert.equal(calls[1].args[1], null);
  assert.equal(FLAG_COPY.duplicate_ledger.label.length > 0, true);
});

test('the admin page treats an unknown view as not deployed yet', () => {
  const source = readFileSync(new URL('../../../landing/admin/admin.js', import.meta.url), 'utf8');
  assert.match(source, /function gradedViewUnsupported/);
  assert.match(source, /Unknown view/);
  assert.match(source, /graded_picks/);
  assert.match(source, /ungraded_past_final/);
  assert.match(source, /gradedLines/);
  const html = readFileSync(new URL('../../../landing/admin/index.html', import.meta.url), 'utf8');
  assert.match(html, /route === 'graded_picks'/);
  assert.match(html, /gradedUnsupported/);
  assert.match(html, /Couldn't load graded picks/);
  assert.match(html, /gradedError/);
  assert.match(html, /deployed <code>admin_query<\/code> function, which doesn't/);
  assert.equal(html.includes('This preview is calling'), false);
  assert.equal(source.includes('Waiting on a deploy of admin_query'), false);
  assert.equal(html.includes('backdrop-filter'), false);
  assert.match(html, /x-text="sqlResult \? `\$\{sqlResult\.row_count\}/);
  assert.equal(html.includes('x-text="`${sqlResult.row_count}'), false);
});
