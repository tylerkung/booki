import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';

import {
  confirmStoredFinal,
  easternDate,
  scoreboardUrl,
} from './espn_score.ts';
import { runGradeDryRun } from './grade_dry_run.ts';
import { gradeBet } from './grading.ts';
import { gradeSettledParlayLegsFromScores } from './parlay_leg_grade.ts';

/**
 * The three games graded from stale finals on Dec 16, 2026.
 * Scores are away-home, matching the stored events columns.
 */
const GAMES = [
  {
    name: 'Michigan',
    eventId: 'event-michigan',
    legId: '62f2770d-c346-4dad-92d4-d1938cb26771',
    espnId: '401920537',
    sport: 'Basketball',
    league: 'NCAAB',
    start: '2026-11-26T20:30:00.000Z',
    eastern: '20261126',
    path: '/basketball/mens-college-basketball/',
    away: 'Miami Hurricanes',
    home: 'Michigan Wolverines',
    espnHome: 'Michigan Wolverines',
    staleAway: 22,
    staleHome: 21,
    espnAway: 97,
    espnHomeScore: 70,
    market: 'spread',
    side: 'Michigan Wolverines +2.5',
    correct: 'loss',
  },
  {
    name: 'Flyers',
    eventId: 'event-flyers',
    legId: '04e56870-d4f5-479a-9d7b-f6eb5d0bf131',
    espnId: '401892828',
    sport: 'Hockey',
    league: 'NHL',
    start: '2026-12-01T00:00:00.000Z',
    eastern: '20261130',
    path: '/hockey/nhl/',
    away: 'Philadelphia Flyers',
    home: 'Toronto Maple Leafs',
    espnHome: 'Toronto Maple Leafs',
    staleAway: 1,
    staleHome: 1,
    espnAway: 2,
    espnHomeScore: 3,
    market: 'moneyline',
    side: 'Philadelphia Flyers',
    correct: 'loss',
  },
  {
    name: 'Penguins',
    eventId: 'event-penguins',
    legId: 'f5df721b-b950-495e-b71e-8c1a345f0946',
    espnId: '401892841',
    sport: 'Hockey',
    league: 'NHL',
    start: '2026-12-03T00:00:00.000Z',
    eastern: '20261202',
    path: '/hockey/nhl/',
    away: 'Pittsburgh Penguins',
    home: 'St Louis Blues',
    espnHome: 'St. Louis Blues',
    staleAway: 1,
    staleHome: 1,
    espnAway: 3,
    espnHomeScore: 2,
    market: 'moneyline',
    side: 'Pittsburgh Penguins',
    correct: 'win',
  },
];

function board(game, { away, home, completed }) {
  return {
    events: [{
      id: game.espnId,
      competitions: [{
        status: { type: { completed, name: completed ? 'STATUS_FINAL' : 'STATUS_IN_PROGRESS' } },
        competitors: [
          { homeAway: 'home', score: String(home), team: { displayName: game.espnHome } },
          { homeAway: 'away', score: String(away), team: { displayName: game.away } },
        ],
      }],
    }],
  };
}

function jsonResponse(body, status = 200) {
  return new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
}

function stored(game, away, home) {
  return {
    id: game.eventId,
    sport: game.sport,
    league: game.league,
    homeTeam: game.home,
    awayTeam: game.away,
    homeScore: home,
    awayScore: away,
    startTime: game.start,
  };
}

test('eastern dates land on the ESPN scoreboard that has each game', () => {
  for (const game of GAMES) {
    assert.equal(easternDate(game.start), game.eastern, game.name);
    const url = scoreboardUrl(game.sport, game.league, game.eastern);
    assert.ok(url.includes(game.path), game.name);
    assert.ok(url.includes(`dates=${game.eastern}`), game.name);
  }
  assert.match(scoreboardUrl('Basketball', 'NCAAB', '20261126'), /groups=50/);
});

test('ESPN final that matches the stored score grades as today', async () => {
  for (const game of GAMES) {
    const urls = [];
    const decision = await confirmStoredFinal(
      stored(game, game.espnAway, game.espnHomeScore),
      {
        fetch: async (url) => {
          urls.push(String(url));
          return jsonResponse(board(game, {
            away: game.espnAway,
            home: game.espnHomeScore,
            completed: true,
          }));
        },
      },
    );
    assert.equal(decision.action, 'grade', game.name);
    assert.equal(decision.espnEventId, game.espnId, game.name);
    assert.match(urls[0], new RegExp(`dates=${game.eastern}`), game.name);
    const graded = gradeBet(
      { id: game.legId, market: game.market, side: game.side },
      {
        homeScore: game.espnHomeScore,
        awayScore: game.espnAway,
        homeTeam: game.home,
        awayTeam: game.away,
      },
    );
    assert.equal(graded.result, game.correct, game.name);
  }
});

test('ESPN final with a different score leaves the pick ungraded', async () => {
  for (const game of GAMES) {
    const decision = await confirmStoredFinal(stored(game, game.staleAway, game.staleHome), {
      fetch: async () => jsonResponse(board(game, {
        away: game.espnAway,
        home: game.espnHomeScore,
        completed: true,
      })),
    });
    assert.equal(decision.action, 'skip', game.name);
    assert.equal(decision.reason, 'mismatch', game.name);
    assert.match(decision.warning, new RegExp(game.eventId));
    assert.match(decision.warning, new RegExp(game.espnId));
    assert.match(decision.warning, new RegExp(`${game.staleAway}-${game.staleHome}`));
    assert.match(decision.warning, new RegExp(`${game.espnAway}-${game.espnHomeScore}`));
  }
});

test('an unreachable scoreboard or an unmatched game skips grading', async () => {
  for (const game of GAMES) {
    const down = await confirmStoredFinal(stored(game, game.staleAway, game.staleHome), {
      fetch: async () => {
        throw new Error('network down');
      },
    });
    assert.equal(down.action, 'skip', game.name);
    assert.equal(down.reason, 'unreachable', game.name);
    assert.match(down.warning, new RegExp(game.eventId));

    const missing = await confirmStoredFinal(stored(game, game.staleAway, game.staleHome), {
      fetch: async () => jsonResponse({ events: [] }),
    });
    assert.equal(missing.action, 'skip', game.name);
    assert.equal(missing.reason, 'unmatched', game.name);
    assert.match(missing.warning, new RegExp(game.eventId));

    const http = await confirmStoredFinal(stored(game, game.staleAway, game.staleHome), {
      fetch: async () => jsonResponse({ message: 'nope' }, 503),
    });
    assert.equal(http.reason, 'unreachable', game.name);
  }
});

test('a scoreboard game that is not final is not graded', async () => {
  const game = GAMES[0];
  const decision = await confirmStoredFinal(stored(game, game.espnAway, game.espnHomeScore), {
    fetch: async () => jsonResponse(board(game, {
      away: game.espnAway,
      home: game.espnHomeScore,
      completed: false,
    })),
  });
  assert.equal(decision.action, 'skip');
  assert.equal(decision.reason, 'not_final');
  assert.match(decision.warning, /401920537/);
});

function legClient(game, away, home) {
  const tables = [];
  const updates = [];
  function builder(table, rows) {
    const state = { patch: null };
    const done = () => {
      if (state.patch) {
        updates.push({ table, patch: state.patch });
        return { data: { id: game.legId, status: 'settled', grade_result: state.patch.grade_result }, error: null };
      }
      return { data: rows, error: null };
    };
    const chain = {
      select() { return chain; },
      eq() { return chain; },
      is() { return chain; },
      in() { return chain; },
      not() { return chain; },
      update(patch) { state.patch = patch; return chain; },
      maybeSingle() { return Promise.resolve(done()); },
      then(resolve, reject) { return Promise.resolve(done()).then(resolve, reject); },
    };
    return chain;
  }
  const client = {
    from(table) {
      tables.push(table);
      if (table === 'bets' && tables.filter((name) => name === 'bets').length === 1) {
        return builder(table, [{
          id: game.legId,
          event_id: game.eventId,
          market: game.market,
          side: game.side,
          bookie_id: 'book',
          is_parlay: true,
          status: 'settled',
          grade_result: null,
        }]);
      }
      if (table === 'events') {
        return builder(table, [{
          id: game.eventId,
          home_team: game.home,
          away_team: game.away,
          home_score: home,
          away_score: away,
          status: 'final',
          sport: game.sport,
          league: game.league,
          start_time: game.start,
        }]);
      }
      return builder(table, []);
    },
  };
  return { client, tables, updates };
}

test('the backfill does not write a leg when ESPN disagrees', async () => {
  const game = GAMES[0];
  const { client, tables, updates } = legClient(game, game.staleAway, game.staleHome);
  const warnings = [];
  const original = console.warn;
  console.warn = (...args) => { warnings.push(args.map(String).join(' ')); };
  try {
    const result = await gradeSettledParlayLegsFromScores(client, {
      espn: {
        fetch: async () => jsonResponse(board(game, {
          away: game.espnAway,
          home: game.espnHomeScore,
          completed: true,
        })),
      },
    });
    assert.equal(result.graded, 0);
    assert.equal(updates.length, 0);
    assert.equal(tables.includes('ledger_entries'), false);
    assert.match(warnings.join('\n'), /event-michigan/);
    assert.match(warnings.join('\n'), /22-21/);
    assert.match(warnings.join('\n'), /97-70/);
    assert.match(warnings.join('\n'), /401920537/);
  } finally {
    console.warn = original;
  }
});

test('the backfill writes the ESPN-matching result and no ledger row', async () => {
  for (const game of GAMES) {
    const { client, tables, updates } = legClient(game, game.espnAway, game.espnHomeScore);
    const result = await gradeSettledParlayLegsFromScores(client, {
      espn: {
        fetch: async () => jsonResponse(board(game, {
          away: game.espnAway,
          home: game.espnHomeScore,
          completed: true,
        })),
      },
    });
    assert.equal(result.graded, 1, game.name);
    assert.equal(updates.length, 1, game.name);
    assert.equal(updates[0].table, 'bets', game.name);
    assert.equal(updates[0].patch.grade_result, game.correct, game.name);
    assert.equal('status' in updates[0].patch, false, game.name);
    assert.equal(tables.includes('ledger_entries'), false, game.name);
  }
});

test('the backfill writes nothing when ESPN cannot be reached', async () => {
  const game = GAMES[1];
  const { client, updates } = legClient(game, game.staleAway, game.staleHome);
  const result = await gradeSettledParlayLegsFromScores(client, {
    espn: { fetch: async () => { throw new Error('timeout'); } },
  });
  assert.equal(result.graded, 0);
  assert.equal(updates.length, 0);
});

test('dry run reports the mismatch and does not grade the stale score', async () => {
  const game = GAMES[0];
  const client = {
    from(table) {
      const rows = table === 'bets'
        ? [{
          id: game.legId,
          ticket_id: null,
          is_parlay: false,
          market: game.market,
          side: game.side,
          odds: -110,
          stake: 10,
          event_id: game.eventId,
          status: 'accepted',
          grade_result: null,
        }]
        : [{
          id: game.eventId,
          sport: game.sport,
          league: game.league,
          start_time: game.start,
          status: 'final',
          home_team: game.home,
          away_team: game.away,
          home_score: game.staleHome,
          away_score: game.staleAway,
        }];
      const filters = [];
      const builder = {
        select() { return builder; },
        eq(column, value) { filters.push([column, value]); return builder; },
        in() { return builder; },
        limit() { return builder; },
        maybeSingle() {
          const hit = rows.find((row) => filters.every(([column, value]) => row[column] === value)) ?? null;
          return Promise.resolve({ data: hit, error: null });
        },
        then(resolve) {
          resolve({
            data: rows.filter((row) => filters.every(([column, value]) => row[column] === value)),
            error: null,
          });
        },
      };
      return builder;
    },
  };
  const report = await runGradeDryRun(
    client,
    { bet_id: game.legId },
    async () => ({ statline: null, statsFinal: false }),
    {
      fetch: async () => jsonResponse(board(game, {
        away: game.espnAway,
        home: game.espnHomeScore,
        completed: true,
      })),
    },
  );
  assert.equal(report.dry_run, true);
  assert.equal(report.writes, 0);
  assert.equal(report.result, 'pending');
  assert.match(report.legs[0].detail, /22-21/);
  assert.match(report.legs[0].detail, /97-70/);
  assert.match(report.legs[0].detail, /401920537/);
});

function datedBoard(id, awayName, awayScore, homeName, homeScore, start) {
  const event = {
    id,
    competitions: [{
      status: { type: { completed: true, name: 'STATUS_FINAL' } },
      competitors: [
        { homeAway: 'home', score: String(homeScore), team: { displayName: homeName } },
        { homeAway: 'away', score: String(awayScore), team: { displayName: awayName } },
      ],
    }],
  };
  if (start) {
    event.date = start;
    event.competitions[0].startDate = start;
  }
  return { events: [event] };
}

test('a failed main board does not grade the previous day of a series', async () => {
  const game = GAMES[1];
  const storedStart = '2026-12-01T00:30:00.000Z';
  const decision = await confirmStoredFinal({
    ...stored(game, 1, 1),
    startTime: storedStart,
  }, {
    fetch: async (url) => {
      const href = String(url);
      if (href.includes('dates=20261130')) return jsonResponse({ events: [] }, 500);
      if (href.includes('dates=20261129')) {
        return jsonResponse(datedBoard('401892800', game.away, 1, game.espnHome, 1, '2026-11-30T00:30:00.000Z'));
      }
      return jsonResponse({ events: [] });
    },
  });
  assert.equal(decision.action, 'skip');
  assert.equal(decision.reason, 'unmatched');
  assert.match(decision.warning, /more than 6 hours/);
  assert.match(decision.warning, /leaving picks ungraded/);
});

test('a late UTC puck drop on the next board matches inside 6 hours', async () => {
  const game = GAMES[1];
  const storedStart = '2026-12-01T00:30:00.000Z';
  const decision = await confirmStoredFinal({
    ...stored(game, game.espnAway, game.espnHomeScore),
    startTime: storedStart,
  }, {
    fetch: async (url) => {
      const href = String(url);
      if (href.includes('dates=20261201')) {
        return jsonResponse(datedBoard(game.espnId, game.away, game.espnAway, game.espnHome, game.espnHomeScore, storedStart));
      }
      return jsonResponse({ events: [] });
    },
  });
  assert.equal(decision.action, 'grade');
  assert.equal(decision.espnEventId, game.espnId);
  const graded = gradeBet(
    { id: game.legId, market: game.market, side: game.side },
    {
      homeScore: game.espnHomeScore,
      awayScore: game.espnAway,
      homeTeam: game.home,
      awayTeam: game.away,
    },
  );
  assert.equal(graded.result, 'loss');
});

test('two adjacent candidates are not graded', async () => {
  const game = GAMES[1];
  const storedStart = '2026-12-01T00:30:00.000Z';
  const decision = await confirmStoredFinal({
    ...stored(game, game.espnAway, game.espnHomeScore),
    startTime: storedStart,
  }, {
    fetch: async (url) => {
      const href = String(url);
      if (href.includes('dates=20261129')) {
        return jsonResponse(datedBoard('401892799', game.away, 4, game.espnHome, 2, '2026-11-30T22:30:00.000Z'));
      }
      if (href.includes('dates=20261201')) {
        return jsonResponse(datedBoard(game.espnId, game.away, game.espnAway, game.espnHome, game.espnHomeScore, storedStart));
      }
      return jsonResponse({ events: [] });
    },
  });
  assert.equal(decision.action, 'skip');
  assert.equal(decision.reason, 'unmatched');
  assert.match(decision.warning, /2 ESPN games/);
  assert.match(decision.warning, /leaving picks ungraded/);
});

test('an adjacent game with no start time is not graded', async () => {
  const game = GAMES[1];
  const decision = await confirmStoredFinal({
    ...stored(game, game.espnAway, game.espnHomeScore),
    startTime: '2026-12-01T00:30:00.000Z',
  }, {
    fetch: async (url) => {
      if (String(url).includes('dates=20261201')) {
        return jsonResponse(datedBoard(game.espnId, game.away, game.espnAway, game.espnHome, game.espnHomeScore, null));
      }
      return jsonResponse({ events: [] });
    },
  });
  assert.equal(decision.action, 'skip');
  assert.match(decision.warning, /no start time/);
});

test('migration 072 flips only the three leg results and does not touch the ledger', () => {
  const sql = readFileSync(new URL('../../migrations/072_correct_three_parlay_leg_results.sql', import.meta.url), 'utf8');
  assert.match(sql, /NOT APPLIED/);
  assert.match(sql, /Tyler applies this file manually/);
  assert.match(sql, /^BEGIN;/m);
  assert.match(sql, /^COMMIT;/m);
  assert.doesNotMatch(sql, /INSERT\s+INTO\s+ledger_entries/i);
  assert.doesNotMatch(sql, /UPDATE\s+ledger_entries/i);
  assert.doesNotMatch(sql, /DELETE\s+FROM\s+ledger_entries/i);
  assert.doesNotMatch(sql, /UPDATE\s+settlement_events/i);
  assert.doesNotMatch(sql, /INSERT\s+INTO\s+settlement_events/i);
  assert.match(sql, /SET grade_result = rec\.to_result/);
  assert.match(sql, /grade_result = rec\.from_result/);
  assert.match(sql, /62f2770d-c346-4dad-92d4-d1938cb26771.*win.*loss/s);
  assert.match(sql, /04e56870-d4f5-479a-9d7b-f6eb5d0bf131.*push.*loss/s);
  assert.match(sql, /f5df721b-b950-495e-b71e-8c1a345f0946.*push.*win/s);
  assert.match(sql, /8878cfeb-cc50-4a62-928d-3d3fddcc5787/);
  assert.match(sql, /c2aa18ec/);
  assert.match(sql, /29217e89/);
  assert.match(sql, /ticket_id::text ILIKE 'fe822d04%'/);
  assert.match(sql, /ticket_id::text ILIKE 'b578ac98%'/);
  assert.match(sql, /e4df12ed/);
  assert.match(sql, /297c5d53/);
  assert.doesNotMatch(sql, /le\.id::text ILIKE 'fe822d04%'/);
  assert.doesNotMatch(sql, /se\.id::text ILIKE 'fe822d04%'/);
  assert.match(sql, /COALESCE\(max\(seq\), 0\)/);
  assert.match(sql, /WHERE id = rec\.leg_id/);
  assert.match(sql, /AND grade_result = rec\.from_result/);
  assert.match(sql, /active_settlements/);
});

test('score graders confirm with ESPN and manual grade_bet does not', () => {
  const live = readFileSync(new URL('../refresh_live_scores/index.ts', import.meta.url), 'utf8');
  const refresh = readFileSync(new URL('../auto_refresh_games/index.ts', import.meta.url), 'utf8');
  const writer = readFileSync(new URL('./parlay_leg_grade.ts', import.meta.url), 'utf8');
  const dry = readFileSync(new URL('./grade_dry_run.ts', import.meta.url), 'utf8');
  const manual = readFileSync(new URL('../grade_bet/index.ts', import.meta.url), 'utf8');
  assert.match(live, /gateFinalGrade/);
  assert.match(refresh, /gateFinalGrade/);
  assert.match(writer, /confirmStoredFinal/);
  assert.match(dry, /confirmStoredFinal/);
  assert.doesNotMatch(manual, /confirmStoredFinal|gateFinalGrade|espn_score/);
  assert.doesNotMatch(writer, /from\('ledger_entries'\)/);
});
