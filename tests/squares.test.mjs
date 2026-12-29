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
assert.equal(scored.total, 20);

const closest = Logic.scoreProps(
  { exact_combined_final: '46' },
  { exact_combined_final: '45' },
  {
    guestToken: 'b',
    entries: [
      { guest_token: 'a', picks: { exact_combined_final: '50' } },
      { guest_token: 'b', picks: { exact_combined_final: '46' } },
    ],
  },
);
assert.equal(closest.breakdown.find((row) => row.id === 'exact_combined_final').state, 'correct');
assert.equal(scored.breakdown.find((row) => row.id === 'overtime').state, 'missed');
assert.equal(scored.breakdown.find((row) => row.id === 'gatorade_color').state, 'pending');
assert.equal(Logic.scoreProps({}, { coin_toss: 'heads' }).breakdown.find((row) => row.id === 'coin_toss').state, 'unpicked');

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
assert.match(conflict.message, /Row 1, Column 1 was just claimed/);
assert.deepEqual(conflict.taken, [{ row: 0, col: 0 }]);

openCells[11].guest_token = 'other-guest';
const multiConflict = Logic.validateClaim({
  cells: openCells,
  wanted: [{ row: 0, col: 0 }, { row: 1, col: 1 }],
  guestToken: 'me',
  status: 'open',
});
assert.equal(multiConflict.taken.length, 2);
assert.match(multiConflict.message, /Row 1, Column 1 · Row 2, Column 2 were just claimed/);

assert.equal(typeof Logic.parsePerSquareAmount, 'undefined');
assert.equal(Logic.remainingAllowance(2, 1), 1);
assert.equal(Logic.coordLabel(3, 6), 'Row 4, Column 7');
assert.equal(Logic.holdSquaresCopy(1), 'You hold 1 square.');
assert.equal(Logic.holdSquaresCopy(2), 'You hold 2 squares.');
assert.equal(Logic.claimLimitCopy(5), 'You can claim up to 5 squares.');
assert.equal(Logic.claimLimitCopy(null), 'You can claim as many open squares as you want.');
assert.equal(Logic.rankOrdinal(2), '2nd');
assert.equal(Logic.periodTag('half'), 'H');
assert.equal(Logic.periodTag('final'), 'F');

const twentyFive = Logic.cellDigitPairs(0, 0, topDigits, leftDigits, 'AFC Champ', 'NFC Champ', 25);
assert.equal(twentyFive.label, 'AFC Champ 7 or 0 · NFC Champ 3 or 4');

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

assert.equal(Props.PROP_IDS.length, 20);
assert.deepEqual(Props.PROP_IDS, Logic.PROP_IDS);
assert.equal(Props.labeledProps('AFC Champ', 'NFC Champ').find((prop) => prop.id === 'first_scoring_team').options[0].label, 'AFC Champ');
assert.equal(Props.labeledProps('AFC Champ', 'NFC Champ').find((prop) => prop.id === 'coin_toss_winner').options[1].label, 'NFC Champ');

assert.equal(Logic.claimPanelKind({ isHost: true, status: 'open', hostCell: { row: 4, col: 4 } }), 'host-edit');
assert.equal(Logic.claimPanelKind({ isHost: true, status: 'open', hostCell: null }), 'host-idle');
assert.equal(Logic.claimPanelKind({ isHost: true, status: 'open', hostCell: null, mineSelected: true }), 'host-idle');
assert.equal(Logic.claimPanelKind({ isHost: false, status: 'open', mineSelected: false }), 'guest-claim');
assert.equal(Logic.claimPanelKind({ isHost: false, status: 'locked' }), 'frozen');

const releaseThenOpen = Logic.applyGuestSquareTap(
  { releaseCell: { row: 7, col: 9 }, selected: [] },
  { row: 7, col: 8, mine: false, claimed: false },
);
assert.equal(releaseThenOpen.releaseCell, null);
assert.deepEqual(releaseThenOpen.selected, [{ row: 7, col: 8 }]);
const unselectOpen = Logic.applyGuestSquareTap(releaseThenOpen, { row: 7, col: 8, mine: false, claimed: false });
assert.equal(unselectOpen.releaseCell, null);
assert.deepEqual(unselectOpen.selected, []);
const backToRelease = Logic.applyGuestSquareTap(releaseThenOpen, { row: 7, col: 9, mine: true, claimed: true });
assert.deepEqual(backToRelease.releaseCell, { row: 7, col: 9 });
assert.deepEqual(backToRelease.selected, []);

assert.equal(Logic.isValidEmail('tyler@example.com'), true);
assert.equal(Logic.isValidEmail('not-an-email'), false);
assert.equal(Logic.isValidEmail(''), false);
assert.equal(Logic.isValidEmail('a@b'), false);

assert.equal(Logic.parseSlugFromLocation({ pathname: '/squares/k7m4xp', search: '' }), 'k7m4xp');
assert.equal(Logic.parseSlugFromLocation({ pathname: '/squares/k7m4xp', search: '?demo=1' }), 'k7m4xp');
assert.equal(Logic.parseSlugFromLocation({ pathname: '/squares/', search: '?slug=k7m4xp' }), 'k7m4xp');
assert.equal(Logic.parseSlugFromLocation({ pathname: '/squares/', search: '?b=party-ab12' }), 'party-ab12');
assert.equal(Logic.parseSlugFromLocation({ pathname: '/squares/party-ab12', search: '' }), 'party-ab12');
assert.equal(Logic.parseSlugFromLocation({ pathname: '/squares/', search: '' }), '');
assert.equal(Logic.parseSlugFromLocation({ pathname: '/squares/logic.js', search: '' }), '');
assert.equal(Logic.sharePath('k7m4xp'), '/squares/k7m4xp');
assert.match(Logic.randomBoardCode(), /^[23456789abcdefghjkmnpqrstuvwxyz]{6}$/);
assert.equal(/[01ol]/.test(Logic.BOARD_CODE_ALPHABET), false);

const toml = fs.readFileSync(new URL('../landing/netlify.toml', import.meta.url), 'utf8');
for (const from of ['/squares', '/squares/', '/squares/:code', '/squares/*']) {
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
assert.match(app, /label \|\| 'Close'/);
assert.match(app, /Clear selection/);
assert.match(app, /Confirm ' \+ n \+ ' Square/);
assert.equal(app.includes('Playing as '), false);
assert.match(app, /PropsTpl.PROP_IDS.length/);
assert.match(app, /sq-props-grid/);
assert.match(app, /sq-pick-tile/);
assert.match(app, /data-prop-section/);
assert.match(app, /clear-selection/);
assert.match(app, /sq-btn-saved/);
assert.match(app, /Saved/);
assert.match(app, /No pick · Answer:/);
assert.match(app, /× Missed/);
assert.match(app, /showConversion/);
assert.match(css, /a\.sq-btn:visited/);
assert.match(css, /\.sq-btn-saved/);
assert.match(css, /\.sq-grade-badge\.is-correct/);
assert.match(css, /\.sq-grade-badge\.is-missed/);
assert.match(css, /\.sq-grade-badge\.is-unpicked/);
assert.match(css, /\.sq-cell\.is-win \{[\s\S]*#F5A623/);
assert.match(css, /\.sq-grid-wrap\.is-locked/);
assert.match(app, /team_top: 'AFC Champ'/);
assert.match(app, /team_left: 'NFC Champ'/);
assert.match(app, /sq-team-top/);
assert.match(app, /sq-axis-corner/);
assert.match(app, /teamShort\(b\.team_left\)/);
assert.equal(app.includes('sq-team-left'), false);
assert.equal(css.includes('writing-mode: vertical-rl'), false);
assert.match(css, /\.sq-team-top \{[\s\S]*font-weight: 800;[\s\S]*font-size: 13px;[\s\S]*letter-spacing: 0.04em;/);
assert.match(app, /event.key !== 'Escape'/);
assert.match(app, /state.selected.length/);
assert.match(css, /\.sq-close \{[\s\S]*min-width: 44px/);
assert.match(css, /min-height: 44px/);
assert.match(app, /<svg width="18" height="18" viewBox="0 0 18 18"/);
assert.match(app, /M4.5 4.5L13.5 13.5/);
assert.match(app, /M13.5 4.5L4.5 13.5/);
assert.match(app, /Publish your board/);
assert.match(app, /Confirm your squares/);
assert.match(app, /sq-layer-head/);
assert.equal(app.includes('>×</button>'), false);
assert.match(css, /\.sq-close \{[\s\S]*display: grid; place-items: center/);
assert.match(css, /\.sq-checkout-cta \{[\s\S]*white-space: nowrap/);
assert.match(css, /@media \(max-width: 640px\)[\s\S]*\.sq-checkout-bar \{[\s\S]*flex-direction: column/);
assert.match(css, /@media \(min-width: 641px\)[\s\S]*\.sq-checkout-bar \{ display: none !important; \}/);
assert.match(css, /@media \(min-width: 641px\)[\s\S]*\.sq-rail \{/);
assert.match(css, /--sq-axis-gap: 8px/);
assert.match(css, /\.sq-checkout-clear \{[\s\S]*background: var\(--sq-raised\)/);
assert.match(css, /\.sq-checkout-count \{[\s\S]*color: var\(--sq-text-secondary\)/);
assert.match(app, /sq-checkout-inner/);
assert.match(app, /sq-checkout-actions/);
assert.match(app, /sq-checkout-count/);
assert.equal(app.includes('sq-overlay sq-sheet-overlay" data-act="close-sheet"'), false);
assert.equal(app.includes('sq-overlay" data-act="close-modal"'), false);
assert.match(app, /id="sq-toast"|getElementById\('sq-toast'\)/);
assert.match(page, /id="sq-toast"/);
assert.match(page, /property="og:type" content="website"/);
assert.match(page, /property="og:url" content="https:\/\/bookisports.com\/squares\/"/);
assert.match(page, /property="og:title" content="Super Bowl Squares \+ Party Props — Free \| Booki"/);
assert.match(page, /property="og:description" content="Spin up a free Super Bowl Squares board and Party Props in 10 seconds. No guest signup required."/);
assert.match(page, /property="og:image" content="https:\/\/bookisports.com\/squares\/og-squares.png"/);
assert.match(page, /property="og:image:width" content="1200"/);
assert.match(page, /property="og:image:height" content="630"/);
assert.match(page, /name="twitter:card" content="summary_large_image"/);
assert.match(page, /name="twitter:image" content="https:\/\/bookisports.com\/squares\/og-squares.png"/);
const ogPng = fs.readFileSync(new URL('../landing/squares/og-squares.png', import.meta.url));
assert.equal(ogPng.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10])), true);
assert.equal(ogPng.readUInt32BE(16), 1200);
assert.equal(ogPng.readUInt32BE(20), 630);
assert.match(app, /isTypingInBoardUi/);
assert.match(css, /\.sq-label input, \.sq-label textarea, \.sq-input \{[\s\S]*font-size: 16px/);
assert.equal(app.includes('Simulate Guest / Switch Role'), false);

const mock = fs.readFileSync(new URL('../landing/squares/mock-adapter.js', import.meta.url), 'utf8');
assert.match(mock, /SAMPLE_OFFICIAL/);
assert.match(mock, /stashHostSession/);
assert.match(mock, /restoreHostSession/);
assert.match(mock, /coin_toss: 'heads'/);
assert.equal(mock.includes('Settle with host'), false);
assert.match(mock, /Payout rules stay as set when the board locked/);
assert.match(app, /boardStatusLabel/);
assert.match(app, /Picks on this sheet/);
assert.match(app, /propAnswerLabel/);
const logicSrc = fs.readFileSync(new URL('../landing/squares/logic.js', import.meta.url), 'utf8');
assert.match(logicSrc, /Open for claims/);
assert.match(app, /data-act="host-edit">Save/);
assert.match(app, /closeButton\('clear-selection', 'Clear selection'\)/);
assert.match(app, /sessionStorage/);
assert.match(app, /booki_squares_pending_sel_/);
assert.equal(app.includes('Track picks all year free on Booki'), false);
assert.match(app, /Try Booki Free/);
assert.match(css, /body\.sq-sheet-open \.sq-toast/);
assert.match(css, /calc\(100dvh - 22rem\)/);

const forbidden = [
  'pool',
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
assert.match(migration, /board.top_digits IS NULL AND board.left_digits IS NULL/);
assert.match(app, /Randomize 0–9/);
assert.match(app, /Claims frozen/);
assert.match(app, /boardHasDigits/);
assert.match(migration, /ENABLE ROW LEVEL SECURITY/);
assert.match(migration, /board_size integer NOT NULL DEFAULT 100/);
assert.match(migration, /reverse_enabled boolean NOT NULL DEFAULT false/);
assert.match(migration, /unsold_rule text NOT NULL DEFAULT 'rollover'/);

assert.deepEqual(Logic.boardDims(100), { size: 100, rows: 10, cols: 10 });
assert.deepEqual(Logic.boardDims(50), { size: 50, rows: 5, cols: 10 });
assert.deepEqual(Logic.boardDims(25), { size: 25, rows: 5, cols: 5 });
assert.equal(Logic.digitsCoverZeroToNine(topDigits), true);
assert.equal(Logic.digitsCoverZeroToNine(leftDigits), true);
assert.deepEqual(Logic.axisCellDigits(topDigits, 0, 10), [7]);
assert.deepEqual(Logic.axisCellDigits(topDigits, 0, 5), [7, 0]);
assert.equal(Logic.axisHeaderLabel(topDigits, 2, 5, true), '3 · 4');

const shuffled = Logic.fisherYates([0, 1, 2, 3, 4, 5, 6, 7, 8, 9]);
assert.equal(Logic.digitsCoverZeroToNine(shuffled), true);
for (let d = 0; d <= 9; d++) {
  assert.equal(Logic.axisCellIndex(d, shuffled, 10), shuffled.indexOf(d));
  assert.equal(Logic.axisCellIndex(d, shuffled, 5), Math.floor(shuffled.indexOf(d) / 2));
}

const win50 = Logic.quarterWinner(24, 21, topDigits, leftDigits, 50);
assert.equal(win50.col, 5);
assert.equal(win50.row, Math.floor(leftDigits.indexOf(1) / 2));
const win25 = Logic.quarterWinner(24, 21, topDigits, leftDigits, 25);
assert.equal(win25.col, Math.floor(topDigits.indexOf(4) / 2));
assert.equal(win25.row, Math.floor(leftDigits.indexOf(1) / 2));

const offBoard = Logic.validateClaim({
  cells: [],
  wanted: [{ row: 5, col: 0 }],
  guestToken: 'guest-token',
  status: 'open',
  boardSize: 25,
});
assert.equal(offBoard.error, 'coords');

const reverseSame = Logic.reverseWinner(17, 17, topDigits, leftDigits, 100);
const normalSame = Logic.quarterWinner(17, 17, topDigits, leftDigits, 100);
assert.equal(Logic.sameCell(normalSame, reverseSame), true);

function claimedCells(pairs) {
  return pairs.map(function (pair) {
    return { row_idx: pair[0], col_idx: pair[1], guest_token: 'g', claimed: true };
  });
}

const q1Normal = Logic.quarterWinner(7, 3, topDigits, leftDigits, 100);
const q1Reverse = Logic.reverseWinner(7, 3, topDigits, leftDigits, 100);
assert.equal(Logic.sameCell(q1Normal, q1Reverse), false);

const reverseSplit = Logic.quarterPayouts({
  scores: { q1: { top: 7, left: 3 } },
  cells: claimedCells([[q1Normal.row, q1Normal.col], [q1Reverse.row, q1Reverse.col]]),
  reverseEnabled: true,
  unsoldRule: 'rollover',
  boardSize: 100,
  topDigits: topDigits,
  leftDigits: leftDigits,
});
assert.equal(reverseSplit[0].awards[0].share, 0.1875);
assert.equal(reverseSplit[0].awards[1].share, 0.0625);
assert.equal(reverseSplit[0].awards[0].amount, undefined);
assert.equal(reverseSplit[0].awards[1].amount, undefined);
assert.equal(reverseSplit[0].awards[0].status, 'Normal');
assert.equal(reverseSplit[0].awards[1].status, 'Reverse');

const reverseCombined = Logic.quarterPayouts({
  scores: { q1: { top: 7, left: 7 } },
  cells: claimedCells([[Logic.quarterWinner(7, 7, topDigits, leftDigits, 100).row, Logic.quarterWinner(7, 7, topDigits, leftDigits, 100).col]]),
  reverseEnabled: true,
  unsoldRule: 'rollover',
  boardSize: 100,
  topDigits: topDigits,
  leftDigits: leftDigits,
});
assert.equal(reverseCombined[0].awards.length, 1);
assert.equal(reverseCombined[0].awards[0].share, 0.25);
assert.equal(reverseCombined[0].awards[0].status, 'Normal + Reverse');

const consecutive = Logic.quarterPayouts({
  scores: {
    q1: { top: 7, left: 3 },
    half: { top: 14, left: 10 },
    q3: { top: 17, left: 13 },
    final: { top: 24, left: 21 },
  },
  cells: [],
  reverseEnabled: false,
  unsoldRule: 'rollover',
  boardSize: 100,
  topDigits: topDigits,
  leftDigits: leftDigits,
});
assert.equal(consecutive[0].awards[0].status, 'Unclaimed — rolls over');
assert.equal(consecutive[1].pot, 0.5);
assert.equal(consecutive[2].pot, 0.75);
assert.equal(consecutive[3].pot, 1);
assert.equal(consecutive[3].awards[0].status, 'Unclaimed — host keeps');
assert.equal(consecutive[3].label, 'Final');

const partialReverse = Logic.quarterPayouts({
  scores: {
    q1: { top: 7, left: 3 },
    half: { top: 14, left: 10 },
  },
  cells: claimedCells([[q1Normal.row, q1Normal.col]]),
  reverseEnabled: true,
  unsoldRule: 'rollover',
  boardSize: 100,
  topDigits: topDigits,
  leftDigits: leftDigits,
});
assert.equal(partialReverse[0].awards[0].claimed, true);
assert.equal(partialReverse[0].awards[1].status, 'Unclaimed — rolls over');
assert.equal(partialReverse[0].rolledOut, 0.0625);
assert.equal(partialReverse[1].pot, 0.3125);

const hostKeeps = Logic.quarterPayouts({
  scores: { q1: { top: 7, left: 3 }, half: { top: 14, left: 10 } },
  cells: [],
  reverseEnabled: false,
  unsoldRule: 'host_keeps',
  boardSize: 100,
  topDigits: topDigits,
  leftDigits: leftDigits,
});
assert.equal(hostKeeps[0].awards[0].status, 'Unclaimed — host keeps');
assert.equal(hostKeeps[1].pot, 0.25);

const missingDigits = Logic.quarterPayouts({
  scores: { q1: { top: 7, left: 3 } },
  cells: [],
  reverseEnabled: false,
  unsoldRule: 'rollover',
  boardSize: 100,
  topDigits: null,
  leftDigits: null,
});
assert.equal(missingDigits[0].awards.length, 0);
assert.equal(JSON.stringify(missingDigits).includes('Unclaimed'), false);
assert.match(missingDigits[0].note, /Randomize digits/);

assert.equal(Logic.quarterLabel('half'), 'Halftime');
assert.equal(Logic.quarterLabel('final'), 'Final');
assert.equal(Logic.QUARTER_LABELS.final, 'Final');
assert.equal(Object.values(Logic.QUARTER_LABELS).includes('Q4'), false);
assert.match(Logic.rulesBarText({ board_size: 100, reverse_enabled: false, unsold_rule: 'rollover' }), /100 sq/);
assert.match(Logic.rulesBarText({ board_size: 50, reverse_enabled: true, unsold_rule: 'host_keeps' }), /Reverse: On \(75\/25\)/);
assert.match(Logic.rulesBarText({ board_size: 25, unsold_rule: 'rollover' }), /Final includes overtime/);
assert.equal(Logic.propAnswerLabel('bold_halftime_call', 'graded'), 'Host graded');
assert.equal(Logic.propAnswerLabel('bold_halftime_call', 'Opening song'), 'Opening song');
assert.equal(Logic.boardStatusLabel({ status: 'open' }), 'Open for claims');
assert.equal(Logic.boardStatusLabel({ status: 'locked' }), 'Claims frozen');
assert.equal(Logic.boardStatusLabel({ status: 'locked', top_digits: topDigits, left_digits: leftDigits }), 'Digits locked');
assert.equal(Logic.boardStatusLabel({ status: 'locked', scores: { q1: { top: 7, left: 3 } } }), '● Live');
assert.equal(Logic.boardStatusLabel({ status: 'final', scores: { final: { top: 24, left: 21 } } }), 'Final');

assert.match(app, /Halftime/);
assert.match(app, /Final includes overtime/);
assert.equal(app.includes('Q4'), false);
assert.match(app, /data-size="/);
assert.match(app, /sizeBtn\(100/);
assert.match(app, /Reverse Squares/);
assert.match(app, /Customize rules/);
assert.match(app, /Just for fun/);
assert.match(app, /Office party/);
assert.match(app, /Casual group/);
assert.equal(app.includes('Settle with host'), false);
assert.equal(app.includes('$5/sq'), false);
assert.equal(app.includes('parsePerSquareAmount'), false);
assert.equal(app.includes('award.amount'), false);
assert.equal(app.includes("' · $'"), false);
assert.match(app, /toggle-customize/);
assert.match(app, /sq-switch/);
assert.equal(app.includes('Off by default.'), false);
assert.match(app, /Rollover to next quarter/);
assert.match(css, /\.sq-header-actions \{[^}]*flex-wrap: wrap/);
assert.match(css, /\.sq-team-top \{[\s\S]*border: 0/);
assert.match(css, /\.sq-axis \{[\s\S]*border-color: transparent/);
assert.match(css, /\.sq-rules \{[\s\S]*border: 0/);
assert.match(page, /squares-glass\.css/);
assert.match(page, /class="sq-body squares-glass"/);
assert.equal(fs.existsSync(new URL('../landing/squares/squares-glass.css', import.meta.url)), true);

const glass = fs.readFileSync(new URL('../landing/squares/squares-glass.css', import.meta.url), 'utf8');
assert.match(glass, /--bg-obsidian: #0A0A12/);
assert.match(glass, /--grain-opacity: 0.055/);
assert.match(glass, /backdrop-filter: blur\(var\(--glass-blur\)\)/);
assert.match(glass, /sq-sticky-bar\.glass-panel--cyan[\s\S]*position: fixed/);
assert.match(glass, /sq-header\.glass-nav[\s\S]*position: sticky/);
assert.match(glass, /sq-sandbox\.glass-panel[\s\S]*position:\s*fixed/);
assert.match(glass, /sq-sandbox\.glass-panel[\s\S]*left:\s*auto/);
assert.equal(/\.sq-sandbox\.glass-panel\s*\{[^}]*position:\s*relative/.test(glass), false);
assert.match(css, /@media \(max-width: 640px\)[\s\S]*\.sq-quarters \{ grid-template-columns: repeat\(2, minmax\(0, 1fr\)\); \}/);
assert.equal(app.includes("(rev || both) ? ''"), false);
assert.match(app, /escapeHtml\(cell\.guest_initials \|\| ''\)/);
assert.match(css, /\.sq-cell\.is-rev[\s\S]*flex-direction: column/);
assert.match(app, /if \(!award\.claimed\) return award\.status/);
assert.match(glass, /prefers-reduced-transparency: reduce/);
assert.match(glass, /@supports not \(\(backdrop-filter: blur\(1px\)\)/);
assert.equal(/\.square-cell[^{]*\{[^}]*backdrop-filter:\s*blur/.test(glass), false);
assert.equal(glass.toLowerCase().includes('purple'), false);

assert.equal(Logic.isPlaceholderGuestName(''), true);
assert.equal(Logic.isPlaceholderGuestName('Guest 53'), true);
assert.equal(Logic.isPlaceholderGuestName('guest 10'), true);
assert.equal(Logic.isPlaceholderGuestName('Tyler'), false);
assert.equal(Logic.isGuestIdentityConfirmed({ name: 'Guest 53', initials: 'G53', confirmed: false }), false);
assert.equal(Logic.isGuestIdentityConfirmed({ name: '', initials: '', confirmed: false }), false);
assert.equal(Logic.isGuestIdentityConfirmed({ name: 'Tyler', initials: 'TY', confirmed: true }), true);
assert.equal(Logic.isGuestIdentityConfirmed({ name: 'Tyler', initials: 'TY' }), true);

const identityBoard = {
  cells: [
    { guest_token: 'guest-token-53', guest_name: 'Guest 53', guest_initials: 'G53' },
    { guest_token: 'guest-token-53', guest_name: 'Guest 53', guest_initials: 'G53' },
    { guest_token: 'other-guest', guest_name: 'Alex', guest_initials: 'ALE' },
  ],
  prop_entries: [
    { guest_token: 'guest-token-53', guest_name: 'Guest 53' },
    { guest_token: 'other-guest', guest_name: 'Alex' },
  ],
};
const applied = Logic.applyGuestIdentity(identityBoard, 'guest-token-53', 'Riley Chen', 'RIL');
assert.equal(applied.cellsUpdated, 2);
assert.equal(applied.propsUpdated, 1);
assert.equal(identityBoard.cells[0].guest_initials, 'RIL');
assert.equal(identityBoard.cells[1].guest_name, 'Riley Chen');
assert.equal(identityBoard.cells[2].guest_initials, 'ALE');
assert.equal(identityBoard.prop_entries[0].guest_name, 'Riley Chen');
assert.equal(identityBoard.prop_entries[1].guest_name, 'Alex');

assert.match(app, /isGuestIdentityConfirmed/);
assert.match(app, /openIdentityPrompt\('claim'\)/);
assert.match(app, /openIdentityPrompt\('save-props'\)/);
assert.match(app, /pendingAction === 'save-props'/);
assert.match(app, /state\.tab === 'props' && identityLayer/);
assert.match(app, /identityModalOpen/);
assert.match(app, /confirmed: false/);
assert.match(app, /updateGuestIdentity/);
assert.match(app, /persistGuestIdentity/);
assert.equal(app.includes("sheetOpen = window.innerWidth < 900 && state.view === 'board' && board() && state.tab === 'squares'"), false);

const apiSrc = fs.readFileSync(new URL('../landing/squares/api.js', import.meta.url), 'utf8');
assert.match(apiSrc, /updateGuestIdentity/);
assert.match(apiSrc, /\/guest-identity/);
assert.match(mock, /updateGuestIdentity/);
assert.match(mock, /applyGuestIdentity/);

const apiFn = fs.readFileSync(new URL('../supabase/functions/squares-api/index.ts', import.meta.url), 'utf8');
assert.match(apiFn, /handleUpdateGuestIdentity/);
assert.match(apiFn, /squares_update_guest_identity/);
assert.match(apiFn, /parts\[2\] === 'guest-identity'/);
assert.match(apiFn, /randomBoardCode\(\)/);
assert.equal(apiFn.includes('slugifyTitle'), false);
assert.match(migration, /squares_update_guest_identity/);
assert.match(migration, /squares_boards_slug_check CHECK \(slug ~ '\^\[a-z0-9\]\[a-z0-9-\]\{2,62\}\$'\)/);
assert.match(migration, /UPDATE public.squares_cells/);
assert.match(migration, /UPDATE public.squares_prop_entries/);
assert.equal(/squares_update_guest_identity[\s\S]*status !== 'open'/.test(migration), false);

function memoryStorage() {
  const store = {};
  return {
    getItem(key) { return Object.prototype.hasOwnProperty.call(store, key) ? store[key] : null; },
    setItem(key, value) { store[key] = String(value); },
    removeItem(key) { delete store[key]; },
  };
}

globalThis.localStorage = memoryStorage();
globalThis.SquaresLogic = Logic;
const MockSquaresAdapter = require('../landing/squares/mock-adapter.js');

async function completePendingIdentity(adapter, slug, guest, pending, selected, picks) {
  let prompted = false;
  if (!Logic.isGuestIdentityConfirmed(guest)) {
    prompted = true;
    guest = { token: guest.token, name: 'Riley Chen', initials: 'RIL', confirmed: true };
    const renamed = await adapter.updateGuestIdentity(slug, {
      guest_token: guest.token,
      guest_name: guest.name,
      guest_initials: guest.initials,
    });
    assert.equal(renamed.status, 200);
  }
  if (pending === 'claim') {
    const claimed = await adapter.claim(slug, {
      guest_token: guest.token,
      guest_name: guest.name,
      guest_initials: guest.initials,
      cells: selected,
    });
    assert.equal(claimed.status, 200);
  }
  if (pending === 'save-props') {
    const saved = await adapter.submitProps(slug, {
      guest_token: guest.token,
      guest_name: guest.name,
      picks: picks,
      tiebreaker_total: 47,
    });
    assert.equal(saved.status, 200);
  }
  return { prompted: prompted, guest: guest };
}

const adapter = new MockSquaresAdapter();
await adapter.signUp({ email: 'host@example.com', password: 'password1', displayName: 'Host' });
await adapter.confirmSandboxEmail();
const created = await adapter.createBoard({ title: 'Identity Party', host_display_name: 'Host' });
assert.equal(created.status, 201);
const slug = created.data.slug;
assert.match(slug, /^[23456789abcdefghjkmnpqrstuvwxyz]{6}$/);
const placeholderGuest = { token: 'guest-token-53', name: 'Guest 53', initials: 'G53', confirmed: false };

const claimFlow = await completePendingIdentity(
  adapter,
  slug,
  placeholderGuest,
  'claim',
  [{ row: 0, col: 0 }, { row: 1, col: 1 }],
  {},
);
assert.equal(claimFlow.prompted, true);
let live = await adapter.getBoard(slug, { guestToken: placeholderGuest.token });
const mineCells = live.data.cells.filter(function (cell) { return cell.mine; });
assert.equal(mineCells.length, 2);
assert.equal(mineCells[0].guest_initials, 'RIL');
assert.equal(mineCells[1].guest_name, 'Riley Chen');

const propsGuest = { token: 'guest-token-88', name: 'Guest 88', initials: 'G88', confirmed: false };
const propsFlow = await completePendingIdentity(
  adapter,
  slug,
  propsGuest,
  'save-props',
  [],
  { coin_toss: 'heads', overtime: 'no', mvp_position: 'qb' },
);
assert.equal(propsFlow.prompted, true);
live = await adapter.getBoard(slug, { guestToken: propsGuest.token });
assert.equal(live.data.prop_entry.guest_name, 'Riley Chen');

const renamed = await adapter.updateGuestIdentity(slug, {
  guest_token: placeholderGuest.token,
  guest_name: 'Tyler Kung',
  guest_initials: 'TK',
});
assert.equal(renamed.status, 200);
assert.equal(renamed.data.cells_updated, 2);
live = await adapter.getBoard(slug, { guestToken: placeholderGuest.token });
assert.equal(live.data.cells.filter(function (cell) { return cell.mine; }).every(function (cell) {
  return cell.guest_initials === 'TK' && cell.guest_name === 'Tyler Kung';
}), true);

await adapter.submitProps(slug, {
  guest_token: placeholderGuest.token,
  guest_name: 'Tyler Kung',
  picks: { coin_toss: 'tails' },
  tiebreaker_total: 41,
});
const lockOnlyBoard = await adapter.createBoard({ title: 'Lock Only Party', host_display_name: 'Host' });
assert.equal(lockOnlyBoard.status, 201);
const lockOnlySlug = lockOnlyBoard.data.slug;
const lockOnlyRes = await adapter.hostLock(lockOnlySlug, { randomize: false });
assert.equal(lockOnlyRes.status, 200);
let lockOnlyLive = await adapter.getBoard(lockOnlySlug, {});
assert.equal(lockOnlyLive.data.board.status, 'locked');
assert.equal(lockOnlyLive.data.board.top_digits, null);
assert.equal(lockOnlyLive.data.board.left_digits, null);
assert.ok(lockOnlyLive.data.board.locked_at);
const lockOnlyAgain = await adapter.hostLock(lockOnlySlug, { randomize: false });
assert.equal(lockOnlyAgain.status, 409);
await adapter.hostScores(lockOnlySlug, { scores: { q1: { top: 7, left: 3 } } });
lockOnlyLive = await adapter.getBoard(lockOnlySlug, {});
const missingDigitPayouts = Logic.quarterPayouts({
  scores: lockOnlyLive.data.board.scores,
  cells: lockOnlyLive.data.cells,
  reverseEnabled: false,
  unsoldRule: 'rollover',
  boardSize: 100,
  topDigits: lockOnlyLive.data.board.top_digits,
  leftDigits: lockOnlyLive.data.board.left_digits,
});
assert.equal(missingDigitPayouts[0].awards.length, 0);
assert.equal(JSON.stringify(missingDigitPayouts).includes('Unclaimed'), false);
const laterRandomize = await adapter.hostLock(lockOnlySlug, { randomize: true });
assert.equal(laterRandomize.status, 200);
lockOnlyLive = await adapter.getBoard(lockOnlySlug, {});
assert.equal(Logic.digitsCoverZeroToNine(lockOnlyLive.data.board.top_digits), true);
assert.equal(Logic.digitsCoverZeroToNine(lockOnlyLive.data.board.left_digits), true);
const assignedPayouts = Logic.quarterPayouts({
  scores: lockOnlyLive.data.board.scores,
  cells: lockOnlyLive.data.cells,
  reverseEnabled: false,
  unsoldRule: 'rollover',
  boardSize: 100,
  topDigits: lockOnlyLive.data.board.top_digits,
  leftDigits: lockOnlyLive.data.board.left_digits,
});
assert.equal(assignedPayouts[0].awards.length, 1);
assert.equal(assignedPayouts[0].awards[0].status, 'Unclaimed — rolls over');
const randomizeAgain = await adapter.hostLock(lockOnlySlug, { randomize: true });
assert.equal(randomizeAgain.status, 409);

const lockRandBoard = await adapter.createBoard({ title: 'Lock Randomize Party', host_display_name: 'Host' });
const lockRandRes = await adapter.hostLock(lockRandBoard.data.slug, { randomize: true });
assert.equal(lockRandRes.status, 200);
const lockRandLive = await adapter.getBoard(lockRandBoard.data.slug, {});
assert.equal(lockRandLive.data.board.status, 'locked');
assert.equal(Logic.digitsCoverZeroToNine(lockRandLive.data.board.top_digits), true);
assert.equal(Logic.digitsCoverZeroToNine(lockRandLive.data.board.left_digits), true);

const lockRes = await adapter.hostLock(slug, { randomize: true });
assert.equal(lockRes.status, 200);
const lockedReverse = await adapter.hostSettings(slug, { reverse_enabled: true });
assert.equal(lockedReverse.status, 409);
const lockedUnsold = await adapter.hostSettings(slug, { unsold_rule: 'host_keeps' });
assert.equal(lockedUnsold.status, 409);
live = await adapter.getBoard(slug, { guestToken: placeholderGuest.token });
assert.equal(live.data.board.reverse_enabled, false);
assert.equal(live.data.board.unsold_rule, 'rollover');
const lockedRename = await adapter.updateGuestIdentity(slug, {
  guest_token: placeholderGuest.token,
  guest_name: 'Casey Ng',
  guest_initials: 'CNG',
});
assert.equal(lockedRename.status, 200);
live = await adapter.getBoard(slug, { guestToken: placeholderGuest.token });
assert.equal(live.data.cells.filter(function (cell) { return cell.mine; }).every(function (cell) {
  return cell.guest_initials === 'CNG';
}), true);

await adapter.hostPropsLock(slug);
const boardRename = await adapter.updateGuestIdentity(slug, {
  guest_token: propsGuest.token,
  guest_name: 'Morgan Lee',
  guest_initials: 'MLE',
});
assert.equal(boardRename.status, 200);
assert.equal(boardRename.data.props_updated, 1);
live = await adapter.getBoard(slug, { guestToken: propsGuest.token });
const leader = (live.data.prop_entries || []).find(function (row) { return row.guest_token === propsGuest.token; });
assert.equal(leader.guest_name, 'Morgan Lee');

const badName = await adapter.updateGuestIdentity(slug, {
  guest_token: placeholderGuest.token,
  guest_name: '',
  guest_initials: 'CNG',
});
assert.equal(badName.status, 400);

assert.equal(Math.round(0.25 * 1000) / 10, 25);
assert.equal(Math.round(0.1875 * 1000) / 10, 18.8);
assert.equal(Math.round(0.0625 * 1000) / 10, 6.3);
assert.match(app, /share \+ '% of pot'/);
assert.equal(app.includes('checkoutSummary') && app.includes(' · $'), false);

const moneyNeedles = ['parsePerSquareAmount', 'award.amount', '$5/sq', '$10/sq', '$20/sq', '$5/square', ' · $'];
for (const name of fs.readdirSync(squaresDir)) {
  const text = fs.readFileSync(new URL(name, squaresDir), 'utf8');
  for (const needle of moneyNeedles) {
    assert.equal(text.includes(needle), false, `${name} contains ${needle}`);
  }
}
assert.equal(apiFn.includes('parsePerSquareAmount'), false);
assert.equal(mock.includes('$5/square'), false);

console.log('squares: passed');
