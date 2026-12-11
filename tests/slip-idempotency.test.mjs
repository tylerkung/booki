import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';

function memoryStorage() {
  const data = new Map();
  return {
    getItem(key) { return data.has(key) ? data.get(key) : null; },
    setItem(key, value) { data.set(key, String(value)); },
    removeItem(key) { data.delete(key); },
  };
}

function loadSlip() {
  const code = fs.readFileSync(new URL('../landing/dashboard/slip-payload.js', import.meta.url), 'utf8');
  const sandbox = {};
  vm.runInNewContext(code, sandbox);
  return sandbox.BookiSlip;
}

const slip = {
  mode: 'singles',
  player_id: '33333333-3333-4333-8333-333333333333',
  bookie_id: '22222222-2222-4222-8222-222222222222',
  selections: [
    { event_id: 'E1', market_id: 'M1', side: 'Colorado +3', side_indicator: 'a', odds: -110 },
    { event_id: 'E2', market_id: 'M2', side: 'Over 8.5', side_indicator: 'b', odds: -105 },
  ],
  stakes: { 0: '1', 1: 0 },
  multiStake: '',
};

const api = loadSlip();
const fingerprint = api.slipFingerprint(slip);
const again = api.slipFingerprint({
  ...slip,
  player_id: slip.player_id.toUpperCase(),
  stakes: { 0: 1, 1: '' },
});
assert.equal(fingerprint, again, 'the same slip fingerprints once');

const changed = api.slipFingerprint({ ...slip, stakes: { 0: '5.00' } });
assert.notEqual(fingerprint, changed, 'a new stake is a new slip');

const storage = memoryStorage();
let minted = 0;
const mint = () => `key-${++minted}`;
const first = api.claimSlipKey(storage, fingerprint, mint);
const second = api.claimSlipKey(storage, fingerprint, mint);
assert.equal(first, second, 'a double tap reuses the key');
assert.equal(minted, 1);

const otherStorage = memoryStorage();
const third = api.claimSlipKey(otherStorage, fingerprint, mint);
assert.equal(third, first, 'a second caller on this page reuses the in-memory key');

const fresh = loadSlip();
const fromDisk = fresh.claimSlipKey(storage, fingerprint, mint);
assert.equal(fromDisk, first, 'a retry in this tab reads the stored key');

const newKey = fresh.claimSlipKey(storage, changed, mint);
assert.notEqual(newKey, first);
fresh.releaseSlipKey(storage, changed);
const reminted = fresh.claimSlipKey(storage, changed, () => 'after-release');
assert.equal(reminted, 'after-release');

const multi = fresh.slipFingerprint({
  mode: 'multi',
  player_id: slip.player_id,
  bookie_id: slip.bookie_id,
  selections: slip.selections,
  multiStake: 2,
  combinedOdds: 264,
});
const multiAgain = fresh.slipFingerprint({
  mode: 'multi',
  player_id: slip.player_id,
  bookie_id: slip.bookie_id,
  selections: slip.selections,
  multiStake: '2.00',
  combinedOdds: '264',
});
assert.equal(multi, multiAgain);
assert.notEqual(multi, fingerprint);

const partialSelections = [
  { event_id: 'e1', market_id: 'm-placed', side: 'Colorado +3', side_indicator: 'a', odds: -110 },
  { event_id: 'e2', market_id: 'm-skip', side: 'Idle', side_indicator: 'a', odds: -120 },
  { event_id: 'e3', market_id: 'm-moved', side: 'Over 8.5', side_indicator: 'b', odds: -105 },
];
const partialStakes = { 0: '1', 1: 0, 2: '5' };
const partial = fresh.slipAfterPartialPlace(partialSelections, partialStakes, [
  { index: 1, error: 'line_changed', market_id: 'm-moved' },
]);
assert.equal(partial.placed, 1);
assert.deepEqual(partial.selections.map((s) => s.market_id), ['m-skip', 'm-moved']);
assert.equal(Number(partial.stakes[1]), 5);
assert.equal(Number(partial.stakes[0]) || 0, 0);

const untouched = fresh.slipAfterPartialPlace(partialSelections, partialStakes, [
  { index: 0, error: 'line_changed', market_id: 'm-placed' },
  { index: 1, error: 'line_changed', market_id: 'm-moved' },
]);
assert.equal(untouched.placed, 0);
assert.equal(untouched.selections.length, 3);

const byMarket = fresh.slipAfterPartialPlace(partialSelections, partialStakes, [
  { error: 'line_changed', market_id: 'm-moved' },
]);
assert.equal(byMarket.placed, 1);
assert.equal(byMarket.selections.some((s) => s.market_id === 'm-placed'), false);
assert.equal(byMarket.selections.some((s) => s.market_id === 'm-moved'), true);

const beforeSlip = fresh.slipFingerprint({
  mode: 'singles',
  player_id: slip.player_id,
  bookie_id: slip.bookie_id,
  selections: partialSelections,
  stakes: partialStakes,
});
const afterSlip = fresh.slipFingerprint({
  mode: 'singles',
  player_id: slip.player_id,
  bookie_id: slip.bookie_id,
  selections: partial.selections,
  stakes: partial.stakes,
});
assert.notEqual(beforeSlip, afterSlip);
assert.equal(afterSlip.includes('m-placed'), false);

// Six singles, two of them refused (team total and alt total). The four that
// landed leave the slip. The two that failed stay, with a reason, and the
// reason does not tell the member to re-add a line that is already current.
const six = [0, 1, 2, 3, 4, 5].map((i) => ({
  event_id: `e${i}`,
  market_id: `m${i}`,
  market_type: i === 2 ? 'team_total' : i === 4 ? 'alternate_total' : 'spread',
  side: `Side ${i}`,
  side_indicator: 'a',
  odds: -110,
}));
const sixStakes = { 0: '1', 1: '1', 2: '1', 3: '1', 4: '1', 5: '1' };
const sixFailed = [
  { index: 2, error: 'line_no_longer_offered', market_id: 'm2' },
  { index: 4, error: 'line_no_longer_offered', market_id: 'm4' },
];
function humanize(error, sel) {
  if (error === 'line_no_longer_offered' &&
      (sel.market_type === 'team_total' || sel.market_type === 'alternate_total' || sel.market_type === 'alternate_spread')) {
    return 'That line is still on the board. It could not be placed — your pick is still here.';
  }
  return 'That line is no longer offered. Your pick is still here — remove it and add the current line.';
}
const mixedMoved = fresh.reasonsAfterPartialPlace(
  [
    { market_id: 'placed', market_type: 'spread' },
    { market_id: 'moved', market_type: 'spread' },
    { market_id: 'refused', market_type: 'team_total' },
  ],
  { 0: '1', 1: '1', 2: '1' },
  [
    { index: 1, error: 'line_changed', market_id: 'moved' },
    { index: 2, error: 'line_no_longer_offered', market_id: 'refused' },
  ],
  humanize,
);
assert.deepEqual(mixedMoved.kept.selections.map((s) => s.market_id), ['moved', 'refused']);
assert.equal(mixedMoved.reasons[0], undefined);
assert.equal(mixedMoved.reasons[1].includes('still on the board'), true);

const sixPartial = fresh.reasonsAfterPartialPlace(six, sixStakes, sixFailed, humanize);
assert.equal(sixPartial.kept.placed, 4);
assert.deepEqual(sixPartial.kept.selections.map((s) => s.market_id), ['m2', 'm4']);
assert.equal(sixPartial.reasons[0].includes('still on the board'), true);
assert.equal(sixPartial.reasons[1].includes('re-add'), false);
assert.equal(sixPartial.reasons[0].includes('remove it and add the current line'), false);

const dashboard = fs.readFileSync(new URL('../landing/dashboard/dashboard.js', import.meta.url), 'utf8');
const start = dashboard.indexOf('async submitBetSlip()');
const end = dashboard.indexOf('closeBetSlipSuccess', start);
const fn = dashboard.slice(start, end);
assert.ok(
  fn.indexOf('this.betSlipFailedReasons = {}') > 0 &&
  fn.indexOf('this.betSlipFailedReasons = {}') < fn.indexOf("callEdgeFunction('submit_bets'"),
  'a new submit clears reasons before the request',
);
assert.match(fn, /claimSlipKey/);
assert.match(fn, /releaseSlipKey/);
const blankStake = fresh.unstakedLeftOnSlip(
  [
    { market_id: 'staked' },
    { market_id: 'blank' },
    { market_id: 'also-staked' },
  ],
  { 0: '5', 1: '', 2: '1' },
);
assert.equal(blankStake.placed, 2);
assert.equal(blankStake.selections.length, 1);
assert.equal(blankStake.selections[0].market_id, 'blank');
assert.equal(blankStake.reasons[0], 'Enter a stake for this pick.');

assert.match(fn, /reasonsAfterPartialPlace/);
assert.match(fn, /unstakedLeftOnSlip/);
assert.match(fn, /parlayFailureReasons/);
assert.doesNotMatch(fn, /response\.results/);
assert.doesNotMatch(fn, /crypto\.randomUUID/);
assert.match(fn, /idempotency_payload_mismatch/);

const migration = fs.readFileSync(new URL('../supabase/migrations/065_submit_idempotency.sql', import.meta.url), 'utf8');
assert.match(migration, /defc7465/);
assert.match(migration, /51bd1346/);
assert.match(migration, /0845800d/);
assert.match(migration, /claim_bet_submission/);
assert.doesNotMatch(migration, /UPDATE\s+bets/i);
assert.doesNotMatch(migration, /DELETE\s+FROM\s+bets/i);
assert.doesNotMatch(migration, /DELETE\s+FROM\s+idempotency_keys/i);
assert.doesNotMatch(migration, /UPDATE\s+idempotency_keys/i);
