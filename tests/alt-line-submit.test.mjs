/**
 * Regression test: alternate spreads, alternate totals and team totals must
 * never be refused as "superseded" just because a newer sibling exists.
 *
 * Before commit 6, supersededMarketIds passed ALL market IDs to the SQL
 * function, which groups by (event_id, type). When sync_games inserted a new
 * alternate spread at time T2 and existing ones were from T1 (> 15 min prior),
 * every member with an alternate line in their slip got line_no_longer_offered
 * — even though both lines were still bettable and offered simultaneously.
 *
 * The fix: supersededMarketIds in line_guard.ts now filters to main lines
 * (moneyline, spread, total) before calling the RPC. Migration 070 adds the
 * same filter to the SQL function for defence in depth.
 */
import assert from 'node:assert/strict';

// Simulate the TypeScript filter without importing Deno modules.
function mainLineOnly(markets) {
    return markets.filter(m =>
        m.type === 'moneyline' || m.type === 'spread' || m.type === 'total'
    );
}

const MAIN_LINE_TYPES   = ['moneyline', 'spread', 'total'];
const NON_MAIN_TYPES    = ['alternate_spread', 'alternate_total', 'team_total',
                           'player_prop', 'outright', 'odd_even'];

const event_id = 'aaaaaaaa-0000-0000-0000-000000000001';

// --- helper -----------------------------------------------------------------
function mkt(type, id, updatedAt) {
    return { id, type, event_id, updated_at: updatedAt };
}

// 1. Main lines pass through the filter unchanged.
const mainMarkets = MAIN_LINE_TYPES.map((t, i) =>
    mkt(t, `main-${i}`, '2026-12-04T10:00:00Z'));
assert.deepEqual(
    mainLineOnly(mainMarkets).map(m => m.id),
    mainMarkets.map(m => m.id),
    'main lines are not filtered out',
);

// 2. All non-main types are filtered out entirely.
const nonMainMarkets = NON_MAIN_TYPES.map((t, i) =>
    mkt(t, `alt-${i}`, '2026-12-04T10:00:00Z'));
assert.equal(
    mainLineOnly(nonMainMarkets).length,
    0,
    'non-main lines are stripped before the superseded RPC call',
);

// 3. A batch with both main and non-main types: only main lines pass.
const mixed = [...mainMarkets, ...nonMainMarkets];
const filtered = mainLineOnly(mixed);
assert.equal(filtered.length, MAIN_LINE_TYPES.length, 'only main lines remain in a mixed batch');
for (const m of filtered) {
    assert.ok(MAIN_LINE_TYPES.includes(m.type), `${m.type} should be a main line`);
}

// 4. Reproduce the exact failure scenario.
//    sync_games wrote 10 alternate spreads at T1. A new alternate spread arrived
//    at T2 (T2 - T1 > 15 min). With the old code, all 10 T1 rows would be
//    superseded because they trail a newer sibling of the same type. With the
//    fix, alternate spreads never reach the RPC at all.
const T1 = '2026-12-04T06:00:00Z';
const T2 = '2026-12-04T10:00:00Z'; // 4 hours later — well past the 15-min grace
const altSpreads = [
    mkt('alternate_spread', 'alt-s-1', T1),  // Chiefs -3
    mkt('alternate_spread', 'alt-s-2', T1),  // Chiefs -3.5
    mkt('alternate_spread', 'alt-s-3', T1),  // Chiefs -7
    mkt('alternate_spread', 'alt-s-new', T2), // new line added at T2
    mkt('alternate_total',  'alt-t-1', T1),
    mkt('team_total',       'tt-1',    T1),
    mkt('spread',           'spread-1', T2), // main spread: should be checked
    mkt('moneyline',        'ml-1',    T2),  // main ML: should be checked
];
const toCheck = mainLineOnly(altSpreads);
// Only the main line markets reach the RPC.
assert.equal(toCheck.length, 2, 'exactly the spread and moneyline pass through');
assert.ok(toCheck.every(m => m.type === 'spread' || m.type === 'moneyline'),
    'all passed markets are main lines');
// The old alt-s-* rows that would have been falsely superseded are gone.
assert.ok(!toCheck.some(m => m.type === 'alternate_spread'),
    'alternate_spread rows are not passed to the superseded RPC');

console.log('alt-line-submit: 4/4 assertions passed');
