/**
 * Regression test: alternate spreads, alternate totals and team totals must
 * never be refused as "superseded" just because a newer sibling exists.
 *
 * This imports supersededMarketIds from line_guard.ts. A copied filter would
 * stay green if the real function started sending alt lines again.
 */
import assert from 'node:assert/strict';
import { supersededMarketIds } from '../supabase/functions/_shared/line_guard.ts';

const MAIN_LINE_TYPES = ['moneyline', 'spread', 'total'];
const NON_MAIN_TYPES = ['alternate_spread', 'alternate_total', 'team_total',
                        'player_prop', 'outright', 'odd_even'];

const event_id = 'aaaaaaaa-0000-0000-0000-000000000001';

function mkt(type, id, updatedAt) {
    return { id, type, event_id, updated_at: updatedAt };
}

async function idsSentToRpc(markets) {
    const sent = [];
    const client = {
        rpc(_name, args) {
            sent.push(...(args.p_market_ids || []));
            return Promise.resolve({ data: [], error: null });
        },
    };
    await supersededMarketIds(client, markets);
    return sent;
}

const mainMarkets = MAIN_LINE_TYPES.map((t, i) =>
    mkt(t, `main-${i}`, '2026-12-04T10:00:00Z'));
assert.deepEqual(
    await idsSentToRpc(mainMarkets),
    mainMarkets.map(m => m.id),
    'main lines are not filtered out',
);

const nonMainMarkets = NON_MAIN_TYPES.map((t, i) =>
    mkt(t, `alt-${i}`, '2026-12-04T10:00:00Z'));
assert.deepEqual(
    await idsSentToRpc(nonMainMarkets),
    [],
    'non-main lines are stripped before the superseded RPC call',
);

const mixed = [...mainMarkets, ...nonMainMarkets];
const filtered = await idsSentToRpc(mixed);
assert.equal(filtered.length, MAIN_LINE_TYPES.length, 'only main lines remain in a mixed batch');
for (const id of filtered) {
    const row = mixed.find(m => m.id === id);
    assert.ok(MAIN_LINE_TYPES.includes(row.type), `${row.type} should be a main line`);
}

const T1 = '2026-12-04T06:00:00Z';
const T2 = '2026-12-04T10:00:00Z';
const altSpreads = [
    mkt('alternate_spread', 'alt-s-1', T1),
    mkt('alternate_spread', 'alt-s-2', T1),
    mkt('alternate_spread', 'alt-s-3', T1),
    mkt('alternate_spread', 'alt-s-new', T2),
    mkt('alternate_total',  'alt-t-1', T1),
    mkt('team_total',       'tt-1',    T1),
    mkt('spread',           'spread-1', T2),
    mkt('moneyline',        'ml-1',    T2),
];
const toCheck = await idsSentToRpc(altSpreads);
assert.deepEqual(toCheck, ['spread-1', 'ml-1'], 'exactly the spread and moneyline pass through');

console.log('alt-line-submit: passed against line_guard.ts');
