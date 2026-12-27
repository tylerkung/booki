import assert from 'node:assert/strict';
import fs from 'node:fs';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const Logic = require('../landing/squares/logic.js');
const Props = require('../landing/squares/props-template.js');

const topDigits = [7, 0, 1, 2, 3, 4, 5, 6, 8, 9];
const leftDigits = [3, 4, 0, 1, 2, 5, 6, 7, 8, 9];

// 24-21 → last digits 4 and 1. topDigits index of 4 is col 5; leftDigits index of 1 is row 3.
const winner = Logic.quarterWinner(24, 21, topDigits, leftDigits);
assert.deepEqual(winner, { row: 3, col: 5, topDigit: 4, leftDigit: 1, pair: '4-1' });
assert.equal(Logic.lastDigit(10), 0);
assert.equal(Logic.lastDigit(7), 7);
assert.equal(Logic.quarterWinner(24, 21, null, leftDigits), null);

const pair = Logic.cellDigitPair(0, 0, topDigits, leftDigits, 'AFC', 'NFC');
assert.equal(pair.label, 'AFC 7 · NFC 3');

assert.equal(Logic.deriveInitials('Sarah M.'), 'SM');
assert.equal(Logic.normalizeInitials('ab-cde'), 'ABC');

const results = {
  coin_toss: 'heads',
  overtime: 'no',
  mvp_position: 'qb',
};
const scored = Logic.scoreProps({ coin_toss: 'heads', overtime: 'yes', mvp_position: 'qb' }, results);
assert.equal(scored.correct, 2);
assert.equal(scored.graded, 3);
assert.equal(scored.breakdown.find((row) => row.id === 'overtime').state, 'missed');
assert.equal(scored.breakdown.find((row) => row.id === 'gatorade_color').state, 'pending');

const ranked = Logic.rankPropEntries([
  { guest_token: 'a', guest_name: 'Alex', picks: { coin_toss: 'heads', overtime: 'no' }, tiebreaker_total: 50 },
  { guest_token: 'b', guest_name: 'Sarah', picks: { coin_toss: 'heads', overtime: 'no', mvp_position: 'qb' }, tiebreaker_total: 40 },
  { guest_token: 'c', guest_name: 'Riley', picks: { coin_toss: 'heads', overtime: 'no' }, tiebreaker_total: 46 },
], results, { final: { top: 24, left: 21 } });
assert.equal(ranked[0].guest_name, 'Sarah');
assert.equal(ranked[0].correct, 3);
assert.equal(ranked[1].guest_name, 'Riley');
assert.equal(ranked[1].diff, 1);
assert.equal(ranked[2].guest_name, 'Alex');
assert.equal(ranked[2].diff, 5);

const openCells = [];
for (let r = 0; r < 10; r++) {
  for (let c = 0; c < 10; c++) openCells.push({ row_idx: r, col_idx: c, guest_token: null });
}
openCells[0].guest_token = 'other-guest';

const conflict = Logic.validateClaim({
  cells: openCells,
  wanted: [{ row: 0, col: 0 }],
  guestToken: 'me',
  status: 'open',
});
assert.equal(conflict.ok, false);
assert.equal(conflict.error, 'conflict');
assert.equal(conflict.status, 409);
assert.match(conflict.message, /R1·C1 was just claimed/);
assert.deepEqual(conflict.taken, [{ row: 0, col: 0 }]);

openCells[11].guest_token = 'other-guest';
const multiConflict = Logic.validateClaim({
  cells: openCells,
  wanted: [{ row: 0, col: 0 }, { row: 1, col: 1 }],
  guestToken: 'me',
  status: 'open',
});
assert.equal(multiConflict.taken.length, 2);
assert.match(multiConflict.message, /R1·C1, R2·C2 were just claimed/);

assert.equal(Logic.parsePerSquareAmount('$5/square — settle with host'), 5);
assert.equal(Logic.remainingAllowance(2, 1), 1);
assert.equal(Logic.coordLabel(3, 6), 'R4·C7');

const twoOwned = openCells.map((cell) => Object.assign({}, cell));
twoOwned[1].guest_token = 'me';
twoOwned[2].guest_token = 'me';
const maxed = Logic.validateClaim({
  cells: twoOwned,
  wanted: [{ row: 0, col: 3 }],
  guestToken: 'me',
  maxSquaresPerGuest: 2,
  status: 'open',
});
assert.equal(maxed.ok, false);
assert.equal(maxed.error, 'max_squares');
assert.equal(maxed.status, 409);

const okClaim = Logic.validateClaim({
  cells: twoOwned,
  wanted: [{ row: 0, col: 3 }],
  guestToken: 'me',
  maxSquaresPerGuest: 5,
  status: 'open',
});
assert.equal(okClaim.ok, true);

const locked = Logic.validateClaim({
  cells: openCells,
  wanted: [{ row: 1, col: 1 }],
  guestToken: 'me',
  status: 'locked',
});
assert.equal(locked.error, 'locked');

assert.equal(Props.PROP_IDS.length, 10);
assert.deepEqual(Props.PROP_IDS, Logic.PROP_IDS);
assert.equal(Props.labeledProps('AFC', 'NFC')[3].options[0].label, 'AFC');

assert.equal(Logic.claimPanelKind({ isHost: true, status: 'open', hostCell: { row: 4, col: 4 } }), 'host-edit');
assert.equal(Logic.claimPanelKind({ isHost: true, status: 'open', hostCell: null }), 'host-idle');
assert.equal(Logic.claimPanelKind({ isHost: true, status: 'open', hostCell: null, mineSelected: true }), 'host-idle');
assert.equal(Logic.claimPanelKind({ isHost: false, status: 'open', mineSelected: false }), 'guest-claim');
assert.equal(Logic.claimPanelKind({ isHost: false, status: 'locked' }), 'frozen');

assert.equal(Logic.isValidEmail('tyler@example.com'), true);
assert.equal(Logic.isValidEmail('not-an-email'), false);
assert.equal(Logic.isValidEmail(''), false);
assert.equal(Logic.isValidEmail('a@b'), false);

assert.equal(Logic.parseSlugFromLocation({ pathname: '/squares/party-ab12', search: '' }), 'party-ab12');
assert.equal(Logic.parseSlugFromLocation({ pathname: '/squares/', search: '?b=party-ab12' }), 'party-ab12');
assert.equal(Logic.parseSlugFromLocation({ pathname: '/squares/', search: '' }), '');

const toml = fs.readFileSync(new URL('../landing/netlify.toml', import.meta.url), 'utf8');
for (const from of ['/squares', '/squares/', '/squares/*']) {
  const block = toml.slice(toml.indexOf(`from = "${from}"`));
  assert.equal(block.startsWith(`from = "${from}"`), true, from);
  assert.match(block.slice(0, 180), /to = "\/squares\/index.html"/);
  assert.match(block.slice(0, 180), /status = 200/);
}

const css = fs.readFileSync(new URL('../landing/squares/squares.css', import.meta.url), 'utf8');
assert.match(css, /\.sq-modal[\s\S]*max-height:\s*85dvh/);
assert.match(css, /calc\(28px \+ env\(safe-area-inset-bottom, 0px\)\)/);
assert.match(css, /\.sq-label \{ display: flex; flex-direction: column; gap: 6px;/);
assert.match(css, /gap: 16px/);
assert.match(css, /\.sq-modal \.sq-btn-primary[\s\S]*width: 100%/);

const page = fs.readFileSync(new URL('../landing/squares/index.html', import.meta.url), 'utf8');
assert.match(page, /href="\/squares\/tokens.css"/);
assert.match(page, /src="\/squares\/squares.js"/);
assert.equal(fs.existsSync(new URL('../landing/squares/tokens.css', import.meta.url)), true);
assert.equal(fs.existsSync(new URL('../landing/squares/mock-adapter.js', import.meta.url)), true);

const app = fs.readFileSync(new URL('../landing/squares/squares.js', import.meta.url), 'utf8');
assert.match(app, /claimPanelKind/);
assert.match(app, /Host Mode · tap a square to edit or assign/);
assert.match(app, /Return to Host Mode/);
assert.match(app, /Enter a valid email address/);
assert.match(app, /aria-label="Close"/);
assert.match(app, /Confirm ' \+ n \+ ' Square/);
assert.match(app, /Playing as /);
assert.match(app, /clear-selection/);
assert.match(app, /team_top: 'AFC Champ'/);
assert.match(app, /team_left: 'NFC Champ'/);
assert.match(app, /sq-team-top/);
assert.match(app, /sq-team-left/);
assert.match(css, /\.sq-team-left span \{[\s\S]*writing-mode: vertical-rl/);
assert.match(app, /event.key === 'Escape'/);
assert.match(css, /\.sq-close \{[\s\S]*min-width: 44px/);
assert.match(css, /min-height: 44px/);
assert.equal(app.includes('Simulate Guest / Switch Role'), false);

const mock = fs.readFileSync(new URL('../landing/squares/mock-adapter.js', import.meta.url), 'utf8');
assert.match(mock, /SAMPLE_OFFICIAL/);
assert.match(mock, /stashHostSession/);
assert.match(mock, /restoreHostSession/);
assert.match(mock, /coin_toss: 'heads'/);

const forbidden = [
  'standings',
  'Monday',
  'no credit card required',
  'tamper-evident',
  'tamper-proof',
  'one-tap',
  'SHA-256',
];
const squaresDir = new URL('../landing/squares/', import.meta.url);
for (const name of fs.readdirSync(squaresDir)) {
  const text = fs.readFileSync(new URL(name, squaresDir), 'utf8');
  for (const word of forbidden) {
    assert.equal(text.toLowerCase().includes(word.toLowerCase()), false, `${name} contains ${word}`);
  }
}

const migration = fs.readFileSync(new URL('../supabase/migrations/073_super_bowl_squares.sql', import.meta.url), 'utf8');
assert.match(migration, /CREATE TABLE IF NOT EXISTS public.squares_boards/);
assert.equal(/REFERENCES public\.(bookies|players|bets|events|ledger_entries)/.test(migration), false);
assert.match(migration, /squares_claim_cells/);
assert.match(migration, /ENABLE ROW LEVEL SECURITY/);

console.log('squares: passed');
