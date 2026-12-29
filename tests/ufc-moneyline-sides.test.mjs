/**
 * UFC moneylines where markets.side_a is the home fighter.
 *
 * The games board used to put odds_a on the away row and submit side 'a'
 * for that tap. Detail labels side_a / side_b, so the two pages disagreed
 * and a board tap stored the other fighter. These cases cover both
 * orientations: displayed price next to each fighter, and the side letter
 * the slip submits for the tapped fighter.
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import { createRequire } from 'node:module';
import { resolveStoredLeg } from '../supabase/functions/_shared/market_validation.ts';
import { gradeBet } from '../supabase/functions/_shared/grading.ts';

const require = createRequire(import.meta.url);
const board = require('../landing/dashboard/board_markets.js');

const fresh = new Date().toISOString();

function market( partial ) {
  return {
    id: partial.id,
    event_id: partial.event_id,
    type: 'moneyline',
    side_a: partial.side_a,
    side_b: partial.side_b,
    odds_a: partial.odds_a,
    odds_b: partial.odds_b,
    updated_at: fresh,
    bettable: true,
  };
}

// Live orientation: Ivan Buchinger @ Gokhan Aksu.
// Board used to show Buchinger +115 / Aksu -135.
// Stored: side_a Gokhan Aksu odds_a 115, side_b Ivan Buchinger odds_b -135.
const homeSideAEvent = {
  id: 'ufc-buchinger-aksu',
  away_team: 'Ivan Buchinger',
  home_team: 'Gokhan Aksu',
};
const homeSideAMarket = market({
  id: 'ml-buchinger-aksu',
  event_id: homeSideAEvent.id,
  side_a: 'Gokhan Aksu',
  side_b: 'Ivan Buchinger',
  odds_a: 115,
  odds_b: -135,
});

const awayPickHomeA = board.boardMoneylineForTeam(homeSideAEvent, homeSideAMarket, 'away');
const homePickHomeA = board.boardMoneylineForTeam(homeSideAEvent, homeSideAMarket, 'home');
assert.equal(awayPickHomeA.fighter, 'Ivan Buchinger');
assert.equal(awayPickHomeA.odds, -135, 'away fighter shows side_b price');
assert.equal(awayPickHomeA.indicator, 'b', 'tapping the away fighter submits b');
assert.equal(awayPickHomeA.side, 'Ivan Buchinger');
assert.equal(awayPickHomeA.label, 'Ivan Buchinger ML');
assert.equal(homePickHomeA.fighter, 'Gokhan Aksu');
assert.equal(homePickHomeA.odds, 115, 'home fighter shows side_a price');
assert.equal(homePickHomeA.indicator, 'a', 'tapping the home fighter submits a');
assert.equal(homePickHomeA.side, 'Gokhan Aksu');
assert.equal(homePickHomeA.label, 'Gokhan Aksu ML');

// Matching orientation: Josef Hala @ Vladimír Lengál, side_a is the away fighter.
const awaySideAEvent = {
  id: 'ufc-hala-lengal',
  away_team: 'Josef Hala',
  home_team: 'Vladimír Lengál',
};
const awaySideAMarket = market({
  id: 'ml-hala-lengal',
  event_id: awaySideAEvent.id,
  side_a: 'Josef Hala',
  side_b: 'Vladimír Lengál',
  odds_a: -310,
  odds_b: 280,
});

const awayPickAwayA = board.boardMoneylineForTeam(awaySideAEvent, awaySideAMarket, 'away');
const homePickAwayA = board.boardMoneylineForTeam(awaySideAEvent, awaySideAMarket, 'home');
assert.equal(awayPickAwayA.odds, -310, 'matching bout keeps odds_a on the away row');
assert.equal(awayPickAwayA.indicator, 'a', 'matching bout still submits a for the away fighter');
assert.equal(homePickAwayA.odds, 280, 'matching bout keeps odds_b on the home row');
assert.equal(homePickAwayA.indicator, 'b', 'matching bout still submits b for the home fighter');

// Detail and the organizer card list the first-listed fighter first.
// side_a being the second-listed fighter must not put that fighter on the left.
const homeSideAOrder = board.orderedMoneylineSides(homeSideAEvent, homeSideAMarket);
assert.deepEqual(homeSideAOrder.map((p) => p.fighter), ['Ivan Buchinger', 'Gokhan Aksu']);
assert.deepEqual(homeSideAOrder.map((p) => p.odds), [-135, 115]);
assert.deepEqual(homeSideAOrder.map((p) => p.indicator), ['b', 'a']);
assert.equal(homeSideAOrder[0].side, 'Ivan Buchinger');
assert.equal(homeSideAOrder[1].side, 'Gokhan Aksu');

const awaySideAOrder = board.orderedMoneylineSides(awaySideAEvent, awaySideAMarket);
assert.deepEqual(awaySideAOrder.map((p) => p.fighter), ['Josef Hala', 'Vladimír Lengál']);
assert.deepEqual(awaySideAOrder.map((p) => p.odds), [-310, 280]);
assert.deepEqual(awaySideAOrder.map((p) => p.indicator), ['a', 'b']);
assert.equal(awaySideAOrder[0].side, 'Josef Hala');
assert.equal(awaySideAOrder[1].side, 'Vladimír Lengál');

// Accent fold: event home name without the accent still maps to side_b.
assert.equal(
  board.boardMoneylineForTeam(
    { away_team: 'Josef Hala', home_team: 'Vladimir Lengal' },
    awaySideAMarket,
    'home',
  ).indicator,
  'b',
);

// Fleury / Skvor and Jotko / Muradov, same home-in-side_a orientation.
const fleury = board.boardMoneylineForTeam(
  { away_team: 'Will Fleury', home_team: 'Daniel Skvor' },
  market({
    id: 'ml-fleury',
    event_id: 'fleury',
    side_a: 'Daniel Skvor',
    side_b: 'Will Fleury',
    odds_a: 350,
    odds_b: -450,
  }),
  'away',
);
assert.equal(fleury.odds, -450);
assert.equal(fleury.indicator, 'b');

const jotkoHome = board.boardMoneylineForTeam(
  { away_team: 'Krzysztof Jotko', home_team: 'Makhmud Muradov' },
  market({
    id: 'ml-jotko',
    event_id: 'jotko',
    side_a: 'Makhmud Muradov',
    side_b: 'Krzysztof Jotko',
    odds_a: -160,
    odds_b: 140,
  }),
  'home',
);
assert.equal(jotkoHome.odds, -160);
assert.equal(jotkoHome.indicator, 'a');

// Stored side and grading follow the letter, so board and detail must submit
// the same letter for the same fighter. Price guard reads odds_a / odds_b
// from that letter.
const storedAway = resolveStoredLeg(homeSideAMarket, awayPickHomeA.indicator);
assert.equal(storedAway.ok, true);
assert.equal(storedAway.side, 'Ivan Buchinger');
const storedHome = resolveStoredLeg(homeSideAMarket, homePickHomeA.indicator);
assert.equal(storedHome.ok, true);
assert.equal(storedHome.side, 'Gokhan Aksu');

const detailAwayIndicator = homeSideAMarket.side_b === 'Ivan Buchinger' ? 'b' : 'a';
assert.equal(awayPickHomeA.indicator, detailAwayIndicator, 'board and detail submit the same letter for Buchinger');
assert.equal(
  awayPickHomeA.odds,
  awayPickHomeA.indicator === 'a' ? homeSideAMarket.odds_a : homeSideAMarket.odds_b,
  'submitted price matches the price guard for that letter',
);

const buchingerWins = gradeBet(
  { id: 'pick-buchinger', market: 'moneyline', side: storedAway.side },
  {
    homeScore: 0,
    awayScore: 1,
    homeTeam: 'Gokhan Aksu',
    awayTeam: 'Ivan Buchinger',
  },
);
assert.equal(buchingerWins.result, 'win', 'grading uses the stored fighter name, not the board row');

const aksuWins = gradeBet(
  { id: 'pick-aksu', market: 'moneyline', side: storedHome.side },
  {
    homeScore: 1,
    awayScore: 0,
    homeTeam: 'Gokhan Aksu',
    awayTeam: 'Ivan Buchinger',
  },
);
assert.equal(aksuWins.result, 'win');

// Template and organizer card no longer assume away = odds_a.
const html = fs.readFileSync(new URL('../landing/dashboard/index.html', import.meta.url), 'utf8');
assert.match(html, /toggleBoardMoneyline\(ev, 'away'\)/);
assert.match(html, /toggleBoardMoneyline\(ev, 'home'\)/);
assert.match(html, /boardMoneyline\(ev, 'away'\)\.odds/);
assert.match(html, /boardMoneyline\(ev, 'home'\)\.odds/);
assert.doesNotMatch(
  html,
  /toggleSelection\(ev, getMarketForEvent\(ev\.id, 'h2h'\), 'a', \(ev\.away_team \|\| 'Away'\) \+ ' ML'/,
);
assert.match(html, /moneylinePick\(eventDetail, mkt, 'away'\)\.fighter/);
assert.match(html, /moneylinePick\(eventDetail, mkt, 'home'\)\.fighter/);
assert.match(html, /toggleDetailMoneyline\(gameDetail, mkt, 'away'\)/);
assert.match(html, /toggleDetailMoneyline\(gameDetail, mkt, 'home'\)/);
assert.match(html, /section\.kind === 'pair' && section\.key === 'moneyline'/);
assert.match(html, /section\.kind === 'pair' && section\.key !== 'moneyline'/);
assert.match(html, /mkt\.type === 'totals' \|\| mkt\.type === 'total'/);
assert.match(html, /x-text="mkt\.side_a \|\| 'Over'"/);
assert.match(html, /x-text="mkt\.side_b \|\| 'Under'"/);

// End to end on the dashboard object: tapping each row writes the mapped
// letter, price, and slip label.
const sandbox = {
  console, Date, setTimeout, clearTimeout, Math, Number, String, Object, Promise, Array,
};
vm.runInNewContext(
  fs.readFileSync(new URL('../landing/dashboard/board_markets.js', import.meta.url), 'utf8') +
  '\n' +
  fs.readFileSync(new URL('../landing/dashboard/dashboard.js', import.meta.url), 'utf8') +
  '\n' +
  fs.readFileSync(new URL('../landing/dashboard/slip-payload.js', import.meta.url), 'utf8'),
  sandbox,
);
const app = sandbox.dashboardApp();
app.playerEvents = [homeSideAEvent, awaySideAEvent];
app.playerMarkets = [homeSideAMarket, awaySideAMarket];
app.isEventLocked = () => false;

assert.equal(app.boardMoneyline(homeSideAEvent, 'away').odds, -135);
assert.equal(app.boardMoneyline(homeSideAEvent, 'home').odds, 115);
app.toggleBoardMoneyline(homeSideAEvent, 'away');
assert.equal(app.betSlipSelections.length, 1);
assert.equal(app.betSlipSelections[0].side_indicator, 'b');
assert.equal(app.betSlipSelections[0].odds, -135);
assert.equal(app.betSlipSelections[0].side, 'Ivan Buchinger ML');
const single = sandbox.BookiSlip.singleBetPayload(app.betSlipSelections[0], '10');
assert.equal(single.side, 'b');
assert.equal(single.odds, -135);
assert.equal(single.side_label, 'Ivan Buchinger ML');

app.betSlipSelections = [];
app.toggleBoardMoneyline(awaySideAEvent, 'away');
assert.equal(app.betSlipSelections[0].side_indicator, 'a');
assert.equal(app.betSlipSelections[0].odds, -310);
assert.equal(app.betSlipSelections[0].side, 'Josef Hala ML');

app.betSlipSelections = [];
app.toggleBoardMoneyline(awaySideAEvent, 'home');
assert.equal(app.betSlipSelections[0].side_indicator, 'b');
assert.equal(app.betSlipSelections[0].odds, 280);

// Player detail Winner buttons: listed order, price with the name, letter
// for the tapped fighter. Same map the organizer card uses.
app.gameDetail = homeSideAEvent;
app.gameDetailMarkets = [homeSideAMarket];
const homeDetail = app.orderedMoneylineSides(homeSideAEvent, homeSideAMarket);
assert.equal(homeDetail[0].fighter, 'Ivan Buchinger');
assert.equal(homeDetail[0].odds, -135);
assert.equal(homeDetail[1].fighter, 'Gokhan Aksu');
assert.equal(homeDetail[1].odds, 115);
app.betSlipSelections = [];
app.toggleDetailMoneyline(homeSideAEvent, homeSideAMarket, 'away');
assert.equal(app.betSlipSelections[0].side_indicator, 'b');
assert.equal(app.betSlipSelections[0].odds, -135);
assert.equal(app.betSlipSelections[0].side, 'Ivan Buchinger ML');
app.betSlipSelections = [];
app.toggleDetailMoneyline(homeSideAEvent, homeSideAMarket, 'home');
assert.equal(app.betSlipSelections[0].side_indicator, 'a');
assert.equal(app.betSlipSelections[0].odds, 115);
assert.equal(app.betSlipSelections[0].side, 'Gokhan Aksu ML');

app.gameDetail = awaySideAEvent;
app.gameDetailMarkets = [awaySideAMarket];
const awayDetail = app.orderedMoneylineSides(awaySideAEvent, awaySideAMarket);
assert.equal(awayDetail[0].fighter, 'Josef Hala');
assert.equal(awayDetail[0].odds, -310);
assert.equal(awayDetail[1].fighter, 'Vladimír Lengál');
assert.equal(awayDetail[1].odds, 280);
app.betSlipSelections = [];
app.toggleDetailMoneyline(awaySideAEvent, awaySideAMarket, 'away');
assert.equal(app.betSlipSelections[0].side_indicator, 'a');
assert.equal(app.betSlipSelections[0].odds, -310);
assert.equal(app.betSlipSelections[0].side, 'Josef Hala ML');
app.betSlipSelections = [];
app.toggleDetailMoneyline(awaySideAEvent, awaySideAMarket, 'home');
assert.equal(app.betSlipSelections[0].side_indicator, 'b');
assert.equal(app.betSlipSelections[0].odds, 280);
assert.equal(app.betSlipSelections[0].side, 'Vladimír Lengál ML');

assert.equal((html.match(/>Pick Slip</g) || []).length, 2, 'desktop and mobile slip titles both say Pick Slip');
assert.doesNotMatch(html, />Pick Entry</);

console.log('ufc-moneyline-sides: both orientations map price, order, and side letter');
