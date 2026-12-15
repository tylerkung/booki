/**
 * Read-only graded-picks projection for the admin dashboard.
 *
 * Schema this is built against (there is no picks table and no groups table):
 *
 * - `bets` is the pick. One row per single, and one row per parlay leg.
 *   Legs of a multi share `ticket_id`. `is_parlay` is true on those rows.
 *   `parlay_legs` is the declared leg count, not a JSON list of legs.
 *   `grade_result` is win | loss | push | void. There is no `graded_at`;
 *   grade time is the latest settlement ledger timestamp, else `updated_at`.
 * - `bookies` is the organizer / group (`bookie_id`).
 * - `players` is the member (`player_id`).
 * - `events` is the game. `bets.event_id` is text; `events.id` is uuid.
 *   Sport is `events.sport` (Basketball, Football, …), not the league.
 * - `ledger_entries` is what a settlement posts. `type = 'settlement'` hangs
 *   off one bet id. A parlay posts once, on the lowest leg id
 *   (`settle_parlay_tx`). Amount sign matches `settlement_math`: positive
 *   means the member owes the group, negative means the group owes the member.
 *   A reversal is a later row of `type = 'reversal'`; the settlement row stays.
 *   Active settlements = settlement rows − reversal rows on the ticket.
 *
 * The SQL strings below are fixed. Caller input is bound as $1..$4 only.
 */

import { decideParlay, legStanding } from './parlay_settle.ts';
import { settlementAmount, type GradeResult } from './settlement_math.ts';

export const PAGE_SIZE = 50;
export const MAX_TICKETS = 2000;
export const MAX_UNGRADED = 500;

const RESULTS = ['win', 'loss', 'push', 'void'] as const;
export type PickResult = (typeof RESULTS)[number];

const KINDS = ['single', 'parlay'] as const;
export type PickKind = (typeof KINDS)[number];

export const FLAG_COPY = {
  payout_mismatch: {
    label: 'Payout ≠ ledger',
    detail: 'The amount this grade should have posted differs from the active settlement, or a settled win or loss never posted one.',
  },
  missing_legs: {
    label: 'Missing legs',
    detail: 'The parlay has fewer than two legs, or the row count does not match parlay_legs.',
  },
  legs_missing_results: {
    label: 'Leg without result',
    detail: 'A parlay leg has no grade_result. Early losses leave the other legs ungraded, and a void leg is not this flag.',
  },
  duplicate_ledger: {
    label: 'Duplicate ledger',
    detail: 'Settlement rows minus reversal rows on this ticket is greater than one.',
  },
} as const;

export type FlagCode = keyof typeof FLAG_COPY;

export const REASON_COPY = {
  outright: 'Futures are graded by hand',
  player_prop: 'Prop grading has not posted a result',
  final_without_score: 'Final game has no score',
  awaiting_grade: 'Still open after the game ended',
} as const;

export type ReasonCode = keyof typeof REASON_COPY;

const DAY = /^(\d{4})-(\d{2})-(\d{2})$/;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * Same patterns as admin_query isTestAccount, applied to the member and to
 * the organizer separately. Fixed text inside the statement, never concatenated
 * from the request.
 */
const TEST_GATE = `($1::boolean OR NOT (
  COALESCE(pl.email, '') ~* '^test_stress_'
  OR COALESCE(pl.email, '') ~* '@example\\.com$'
  OR COALESCE(pl.email, '') ~* '^synthetic'
  OR COALESCE(pl.name, '') ~* '^test_stress_'
  OR COALESCE(pl.name, '') ~* '@example\\.com$'
  OR COALESCE(pl.name, '') ~* '^synthetic'
  OR COALESCE(bk.email, '') ~* '^test_stress_'
  OR COALESCE(bk.email, '') ~* '@example\\.com$'
  OR COALESCE(bk.email, '') ~* '^synthetic'
  OR COALESCE(bk.name, '') ~* '^test_stress_'
  OR COALESCE(bk.name, '') ~* '@example\\.com$'
  OR COALESCE(bk.name, '') ~* '^synthetic'
))`;

const GRADED_BODY = `
SELECT
  t.ticket_id,
  t.is_parlay,
  t.declared_legs,
  t.leg_count,
  t.stake,
  t.updated_at,
  t.legs,
  led.entries AS ledger,
  led.last_settlement_at,
  bk.id AS organizer_id,
  bk.name AS organizer_name,
  bk.email AS organizer_email,
  pl.id AS player_id,
  COALESCE(NULLIF(btrim(pl.display_name), ''), pl.name) AS player_name,
  pl.email AS player_email
FROM (
  SELECT
    l.ticket_id,
    (array_agg(l.bookie_id ORDER BY l.id))[1] AS bookie_id,
    (array_agg(l.player_id ORDER BY l.id))[1] AS player_id,
    bool_or(l.is_parlay) AS is_parlay,
    max(l.parlay_legs) AS declared_legs,
    count(*)::int AS leg_count,
    (array_agg(l.stake ORDER BY l.id))[1] AS stake,
    max(l.updated_at) AS updated_at,
    bool_or(
      l.grade_result IS NOT NULL
      OR l.status IN ('graded', 'settled', 'void', 'push')
    ) AS has_grade,
    jsonb_agg(
      jsonb_build_object(
        'id', l.id,
        'event_id', l.event_id,
        'market', l.market,
        'side', l.side,
        'odds', l.odds,
        'stake', l.stake,
        'status', l.status,
        'grade_result', l.grade_result,
        'prop_line', l.prop_line,
        'stat_key', l.stat_key,
        'sport', l.sport,
        'league', l.league,
        'away_team', l.away_team,
        'home_team', l.home_team,
        'event_status', l.event_status,
        'away_score', l.away_score,
        'home_score', l.home_score,
        'start_time', l.start_time,
        'created_at', l.created_at,
        'updated_at', l.updated_at
      )
      ORDER BY l.id
    ) AS legs
  FROM (
    SELECT
      b.id, b.ticket_id, b.bookie_id, b.player_id, b.event_id,
      b.market, b.side, b.odds, b.stake, b.status, b.grade_result,
      b.is_parlay, b.parlay_legs, b.prop_line, b.stat_key,
      b.created_at, b.updated_at,
      e.sport, e.league, e.away_team, e.home_team,
      e.status AS event_status, e.away_score, e.home_score, e.start_time
    FROM bets b
    LEFT JOIN events e ON lower(e.id::text) = lower(b.event_id)
  ) l
  GROUP BY l.ticket_id
) t
JOIN (
  SELECT
    b.ticket_id,
    COALESCE(
      jsonb_agg(
        jsonb_build_object(
          'id', le.id,
          'bet_id', le.bet_id,
          'amount', le.amount,
          'type', le.type,
          'description', le.description,
          'created_at', le.created_at
        )
        ORDER BY le.created_at, le.id
      ) FILTER (WHERE le.id IS NOT NULL),
      '[]'::jsonb
    ) AS entries,
    max(le.created_at) FILTER (WHERE le.type = 'settlement') AS last_settlement_at,
    bool_or(le.type = 'settlement') AS has_settlement
  FROM bets b
  LEFT JOIN ledger_entries le
    ON le.bet_id = b.id
   AND le.type IN ('settlement', 'reversal')
  GROUP BY b.ticket_id
) led ON led.ticket_id = t.ticket_id
JOIN bookies bk ON bk.id = t.bookie_id
JOIN players pl ON pl.id = t.player_id
WHERE (t.has_grade OR led.has_settlement)
  AND /* TEST_GATE */
  AND ($2::text IS NULL OR EXISTS (
    SELECT 1 FROM jsonb_array_elements(t.legs) leg
    WHERE leg->>'sport' = $2::text
  ))
  AND ($3::uuid IS NULL OR t.bookie_id = $3::uuid)
  AND (
    $4::text IS NULL
    OR ($4::text = 'single' AND NOT t.is_parlay)
    OR ($4::text = 'parlay' AND t.is_parlay)
  )
ORDER BY COALESCE(led.last_settlement_at, t.updated_at) DESC
LIMIT ${MAX_TICKETS}
`;

const UNGRADED_WHERE = `
FROM bets b
JOIN events e ON lower(e.id::text) = lower(b.event_id)
JOIN bookies bk ON bk.id = b.bookie_id
JOIN players pl ON pl.id = b.player_id
WHERE b.status IN ('pending', 'accepted', 'readyToGrade')
  AND b.grade_result IS NULL
  AND e.status = 'final'
  AND /* TEST_GATE */
  AND ($2::text IS NULL OR e.sport = $2::text)
  AND ($3::uuid IS NULL OR b.bookie_id = $3::uuid)
  AND (
    $4::text IS NULL
    OR ($4::text = 'single' AND NOT b.is_parlay)
    OR ($4::text = 'parlay' AND b.is_parlay)
  )
`;

const UNGRADED_BODY = `
SELECT
  b.id,
  b.ticket_id,
  b.is_parlay,
  b.parlay_legs,
  b.status,
  b.market,
  b.side,
  b.odds,
  b.stake,
  b.prop_line,
  b.stat_key,
  b.created_at,
  b.updated_at,
  b.event_id,
  e.sport,
  e.league,
  e.away_team,
  e.home_team,
  e.status AS event_status,
  e.away_score,
  e.home_score,
  e.start_time,
  bk.id AS organizer_id,
  bk.name AS organizer_name,
  bk.email AS organizer_email,
  pl.id AS player_id,
  COALESCE(NULLIF(btrim(pl.display_name), ''), pl.name) AS player_name,
  pl.email AS player_email
${UNGRADED_WHERE}
ORDER BY e.start_time DESC NULLS LAST, b.created_at DESC
LIMIT ${MAX_UNGRADED}
`;

const UNGRADED_COUNT_BODY = `
SELECT count(*)::int AS count
${UNGRADED_WHERE}
`;

const SPORTS_BODY = `
SELECT DISTINCT e.sport
FROM bets b
JOIN events e ON lower(e.id::text) = lower(b.event_id)
JOIN players pl ON pl.id = b.player_id
JOIN bookies bk ON bk.id = b.bookie_id
WHERE e.sport IS NOT NULL
  AND /* TEST_GATE */
ORDER BY e.sport
`;

function freezeSql(body: string): string {
  // A function replacer, not a string. TEST_GATE contains $' (the end of a
  // regex) and $1, which String.replaceAll would read as substitution patterns.
  return body.replaceAll('/* TEST_GATE */', () => TEST_GATE).trim();
}

/** Fixed statements. $1 include_test, $2 sport, $3 bookie_id, $4 kind. */
export const GRADED_PICKS_SQL = freezeSql(GRADED_BODY);
export const UNGRADED_PAST_FINAL_SQL = freezeSql(UNGRADED_BODY);
export const UNGRADED_PAST_FINAL_COUNT_SQL = freezeSql(UNGRADED_COUNT_BODY);
export const GRADED_SPORTS_SQL = freezeSql(SPORTS_BODY);

export class GradedPicksError extends Error {
  status: number;
  constructor(message: string, status = 400) {
    super(message);
    this.name = 'GradedPicksError';
    this.status = status;
  }
}

export interface GradedFilters {
  includeTest: boolean;
  from: string | null;
  to: string | null;
  result: PickResult | null;
  sport: string | null;
  bookieId: string | null;
  kind: PickKind | null;
  flagsOnly: boolean;
  page: number;
}

export interface SqlQuery {
  (sql: string, args: readonly unknown[]): Promise<Record<string, unknown>[]>;
}

interface RawLeg {
  id: string;
  event_id: string | null;
  market: string | null;
  side: string | null;
  odds: number;
  stake: number;
  status: string;
  grade_result: string | null;
  prop_line: number | null;
  stat_key: string | null;
  sport: string | null;
  league: string | null;
  away_team: string | null;
  home_team: string | null;
  event_status: string | null;
  away_score: number | null;
  home_score: number | null;
  start_time: string | null;
  created_at: string | null;
  updated_at: string | null;
}

interface LedgerRow {
  id: string;
  bet_id: string | null;
  amount: number;
  type: string;
  description: string | null;
  created_at: string | null;
}

export interface Flag {
  code: FlagCode;
  label: string;
  detail: string;
}

export interface GradedLegView {
  id: string;
  market: string | null;
  side: string | null;
  odds_label: string;
  stake: number;
  status: string;
  grade_result: string | null;
  event_label: string;
  event_sub: string | null;
  sport: string | null;
  missing_result: boolean;
}

export interface GradedTicketView {
  ticket_id: string;
  pick_id: string;
  kind: PickKind;
  graded_at: string;
  organizer: { id: string; name: string | null; email: string | null };
  member: { id: string; name: string | null; email: string | null };
  sport: string | null;
  event_label: string;
  event_sub: string | null;
  pick: string;
  pick_sub: string | null;
  stake: number;
  result: PickResult | 'unresolved';
  payout: number | null;
  posted_amount: number | null;
  ledger: LedgerRow[];
  flags: Flag[];
  legs: GradedLegView[];
}

export interface UngradedRow {
  id: string;
  ticket_id: string;
  pick_id: string;
  kind: PickKind;
  status: string;
  organizer: { id: string; name: string | null; email: string | null };
  member: { id: string; name: string | null; email: string | null };
  sport: string | null;
  event_label: string;
  event_sub: string | null;
  pick: string;
  pick_sub: string | null;
  stake: number;
  reasons: Array<{ code: ReasonCode; label: string }>;
  placed_at: string | null;
}

export interface GradedSummary {
  graded_today: number;
  graded_last_7d: number;
  wins: number;
  losses: number;
  pushes: number;
  voids: number;
  payout: number;
  flagged: number;
  flag_counts: Record<FlagCode, number>;
  ungraded_past_final: number;
}

function num(value: unknown): number {
  if (typeof value === 'number') return Number.isFinite(value) ? value : 0;
  if (typeof value === 'string' && value.trim() !== '') {
    const n = Number(value);
    return Number.isFinite(n) ? n : 0;
  }
  return 0;
}

function numOrNull(value: unknown): number | null {
  if (value == null || value === '') return null;
  const n = typeof value === 'number' ? value : Number(value);
  return Number.isFinite(n) ? n : null;
}

function text(value: unknown): string | null {
  if (value == null) return null;
  if (value instanceof Date) return value.toISOString();
  const s = String(value);
  return s.length ? s : null;
}

function asJson<T>(value: unknown, fallback: T): T {
  if (value == null) return fallback;
  if (typeof value === 'string') {
    try {
      return JSON.parse(value) as T;
    } catch {
      return fallback;
    }
  }
  return value as T;
}

function iso(value: unknown): string | null {
  if (value == null || value === '') return null;
  if (value instanceof Date) return value.toISOString();
  const t = Date.parse(String(value));
  return Number.isNaN(t) ? null : new Date(t).toISOString();
}

export function toCents(amount: number): number {
  return Math.round(amount * 100);
}

function fromCents(cents: number): number {
  return cents / 100;
}

function formatOdds(odds: number): string {
  if (!Number.isFinite(odds)) return '—';
  return (odds > 0 ? '+' : '') + String(odds);
}

function eventLabel(leg: Pick<RawLeg, 'away_team' | 'home_team' | 'event_id'>): string {
  if (leg.away_team === 'Outright' && leg.home_team) return leg.home_team;
  if (leg.away_team && leg.home_team) return `${leg.away_team} @ ${leg.home_team}`;
  if (leg.event_id) return 'Missing event';
  return '—';
}

function eventSub(leg: Pick<RawLeg, 'event_status' | 'away_score' | 'home_score' | 'league'>): string | null {
  const bits: string[] = [];
  if (leg.league) bits.push(leg.league);
  if (leg.event_status) bits.push(leg.event_status);
  if (leg.away_score != null && leg.home_score != null) {
    bits.push(`${leg.away_score}-${leg.home_score}`);
  } else if (leg.event_status === 'final') {
    bits.push('no score');
  }
  return bits.length ? bits.join(' · ') : null;
}

function blankFlagCounts(): Record<FlagCode, number> {
  return {
    payout_mismatch: 0,
    missing_legs: 0,
    legs_missing_results: 0,
    duplicate_ledger: 0,
  };
}

function flag(code: FlagCode): Flag {
  return { code, ...FLAG_COPY[code] };
}

function isResult(value: string): value is GradeResult {
  return value === 'win' || value === 'loss' || value === 'push' || value === 'void';
}

function singleResult(leg: RawLeg): PickResult | 'unresolved' {
  if (leg.grade_result && isResult(leg.grade_result)) return leg.grade_result;
  if (leg.status === 'void') return 'void';
  if (leg.status === 'push') return 'push';
  return 'unresolved';
}

function legMissingResult(leg: RawLeg): boolean {
  if (leg.grade_result && isResult(leg.grade_result)) return false;
  if (leg.status === 'void' || leg.status === 'push') return false;
  return true;
}

function party(id: unknown, name: unknown, email: unknown) {
  return { id: text(id) ?? '', name: text(name), email: text(email) };
}

function parseLeg(raw: Record<string, unknown>): RawLeg {
  return {
    id: text(raw.id) ?? '',
    event_id: text(raw.event_id),
    market: text(raw.market),
    side: text(raw.side),
    odds: num(raw.odds),
    stake: num(raw.stake),
    status: text(raw.status) ?? '',
    grade_result: text(raw.grade_result),
    prop_line: numOrNull(raw.prop_line),
    stat_key: text(raw.stat_key),
    sport: text(raw.sport),
    league: text(raw.league),
    away_team: text(raw.away_team),
    home_team: text(raw.home_team),
    event_status: text(raw.event_status),
    away_score: numOrNull(raw.away_score),
    home_score: numOrNull(raw.home_score),
    start_time: iso(raw.start_time),
    created_at: iso(raw.created_at),
    updated_at: iso(raw.updated_at),
  };
}

function parseLedger(raw: Record<string, unknown>): LedgerRow {
  return {
    id: text(raw.id) ?? '',
    bet_id: text(raw.bet_id),
    amount: num(raw.amount),
    type: text(raw.type) ?? '',
    description: text(raw.description),
    created_at: iso(raw.created_at),
  };
}

function sportOf(legs: RawLeg[]): string | null {
  const sports = [...new Set(legs.map((leg) => leg.sport).filter((s): s is string => !!s))];
  if (sports.length === 0) return null;
  if (sports.length === 1) return sports[0];
  return 'Mixed';
}

function latestIso(values: Array<string | null>): string | null {
  const stamps = values.filter((v): v is string => !!v).sort();
  return stamps.length ? stamps[stamps.length - 1] : null;
}

interface Classified {
  view: GradedTicketView;
  gradedAtMs: number;
  expectedCents: number | null;
  settled: boolean;
}

/**
 * One ticket → the row the admin table renders, including flags.
 * Parlay stake and the anchor bet id follow settle_parlay_tx: lowest leg id.
 */
export function classifyTicket(row: Record<string, unknown>): Classified | null {
  const legs = asJson<Record<string, unknown>[]>(row.legs, [])
    .map(parseLeg)
    .filter((leg) => leg.id)
    .sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
  if (legs.length === 0) return null;

  const ledger = asJson<Record<string, unknown>[]>(row.ledger, [])
    .map(parseLedger)
    .filter((entry) => entry.id && (entry.type === 'settlement' || entry.type === 'reversal'));

  const isParlay = row.is_parlay === true || row.is_parlay === 'true';
  const anchor = legs[0];
  const stake = num(row.stake ?? anchor.stake);
  const settlements = ledger.filter((entry) => entry.type === 'settlement');
  const reversals = ledger.filter((entry) => entry.type === 'reversal').length;
  const active = settlements.length - reversals;
  const latestSettlement = [...settlements].sort((a, b) => {
    const at = a.created_at ?? '';
    const bt = b.created_at ?? '';
    if (at !== bt) return at < bt ? 1 : -1;
    return a.id < b.id ? 1 : -1;
  })[0];
  const postedCents = active >= 1 && latestSettlement ? toCents(latestSettlement.amount) : null;

  let result: PickResult | 'unresolved';
  let expectedCents: number | null;
  if (!isParlay) {
    result = singleResult(anchor);
    expectedCents = isResult(result)
      ? toCents(settlementAmount(result, anchor.stake, anchor.odds))
      : null;
  } else {
    const decision = decideParlay(
      stake,
      legs.map((leg) => ({
        status: leg.status,
        grade_result: leg.grade_result,
        odds: leg.odds,
      })),
    );
    if (decision.action === 'settle' && decision.outcome) {
      if (decision.outcome === 'void') {
        const standings = legs.map((leg) => legStanding({
          status: leg.status,
          grade_result: leg.grade_result,
          odds: leg.odds,
        }));
        result = standings.length > 0 && standings.every((standing) => standing === 'push')
          ? 'push'
          : 'void';
      } else {
        result = decision.outcome;
      }
      expectedCents = decision.amount == null ? null : toCents(decision.amount);
    } else {
      result = 'unresolved';
      expectedCents = null;
    }
  }

  const settled = legs.some((leg) => leg.status === 'settled');
  const flags: Flag[] = [];

  if (isParlay) {
    const declared = numOrNull(row.declared_legs);
    if (declared == null || legs.length < 2 || legs.length !== declared) {
      flags.push(flag('missing_legs'));
    }
    if (legs.some(legMissingResult)) flags.push(flag('legs_missing_results'));
  }

  if (active > 1) flags.push(flag('duplicate_ledger'));

  const payoutDisagrees = expectedCents == null
    ? postedCents != null
    : postedCents == null
      ? settled && expectedCents !== 0
      : expectedCents !== postedCents;
  if (payoutDisagrees) flags.push(flag('payout_mismatch'));

  const gradedAt = latestIso(settlements.map((entry) => entry.created_at))
    ?? latestIso(legs.map((leg) => leg.updated_at))
    ?? anchor.created_at
    ?? new Date(0).toISOString();

  const sport = sportOf(legs);
  const view: GradedTicketView = {
    ticket_id: text(row.ticket_id) ?? anchor.id,
    pick_id: anchor.id,
    kind: isParlay ? 'parlay' : 'single',
    graded_at: gradedAt,
    organizer: party(row.organizer_id, row.organizer_name, row.organizer_email),
    member: party(row.player_id, row.player_name, row.player_email),
    sport,
    event_label: isParlay ? `${legs.length} games` : eventLabel(anchor),
    event_sub: isParlay ? sport : eventSub(anchor),
    pick: isParlay ? 'Multi-pick' : (anchor.side || anchor.market || 'Pick'),
    pick_sub: isParlay
      ? `${legs.length} legs`
      : [anchor.market, formatOdds(anchor.odds)].filter(Boolean).join(' · '),
    stake: fromCents(toCents(stake)),
    result,
    payout: expectedCents == null ? null : fromCents(expectedCents),
    posted_amount: postedCents == null ? null : fromCents(postedCents),
    ledger,
    flags,
    legs: legs.map((leg) => ({
      id: leg.id,
      market: leg.market,
      side: leg.side,
      odds_label: formatOdds(leg.odds),
      stake: fromCents(toCents(leg.stake)),
      status: leg.status,
      grade_result: leg.grade_result,
      event_label: eventLabel(leg),
      event_sub: eventSub(leg),
      sport: leg.sport,
      missing_result: isParlay && legMissingResult(leg),
    })),
  };

  return { view, gradedAtMs: Date.parse(gradedAt), expectedCents, settled };
}

export function ungradedReasons(row: {
  market: string | null;
  stat_key: string | null;
  away_team: string | null;
  home_score: number | null;
  away_score: number | null;
}): ReasonCode[] {
  const reasons: ReasonCode[] = [];
  const market = (row.market ?? '').toLowerCase();
  if (market === 'outright' || market === 'futures' || row.away_team === 'Outright') {
    reasons.push('outright');
  }
  if (market === 'player_prop' || row.stat_key) reasons.push('player_prop');
  if (row.home_score == null || row.away_score == null) reasons.push('final_without_score');
  if (reasons.length === 0) reasons.push('awaiting_grade');
  return reasons;
}

function classifyUngraded(row: Record<string, unknown>): UngradedRow {
  const market = text(row.market);
  const away = text(row.away_team);
  const home = text(row.home_team);
  const reasons = ungradedReasons({
    market,
    stat_key: text(row.stat_key),
    away_team: away,
    home_score: numOrNull(row.home_score),
    away_score: numOrNull(row.away_score),
  });
  const leg: RawLeg = {
    id: text(row.id) ?? '',
    event_id: text(row.event_id),
    market,
    side: text(row.side),
    odds: num(row.odds),
    stake: num(row.stake),
    status: text(row.status) ?? '',
    grade_result: null,
    prop_line: numOrNull(row.prop_line),
    stat_key: text(row.stat_key),
    sport: text(row.sport),
    league: text(row.league),
    away_team: away,
    home_team: home,
    event_status: text(row.event_status),
    away_score: numOrNull(row.away_score),
    home_score: numOrNull(row.home_score),
    start_time: iso(row.start_time),
    created_at: iso(row.created_at),
    updated_at: iso(row.updated_at),
  };
  const isParlay = row.is_parlay === true || row.is_parlay === 'true';
  return {
    id: leg.id,
    ticket_id: text(row.ticket_id) ?? leg.id,
    pick_id: leg.id,
    kind: isParlay ? 'parlay' : 'single',
    status: leg.status,
    organizer: party(row.organizer_id, row.organizer_name, row.organizer_email),
    member: party(row.player_id, row.player_name, row.player_email),
    sport: leg.sport,
    event_label: eventLabel(leg),
    event_sub: eventSub(leg),
    pick: leg.side || leg.market || 'Pick',
    pick_sub: [leg.market, formatOdds(leg.odds)].filter(Boolean).join(' · ') || null,
    stake: fromCents(toCents(leg.stake)),
    reasons: reasons.map((code) => ({ code, label: REASON_COPY[code] })),
    placed_at: leg.created_at,
  };
}

function dayStartUtc(value: string): string | null {
  const match = DAY.exec(value);
  if (!match) return null;
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  const date = new Date(Date.UTC(year, month - 1, day));
  if (
    date.getUTCFullYear() !== year ||
    date.getUTCMonth() !== month - 1 ||
    date.getUTCDate() !== day
  ) {
    return null;
  }
  return date.toISOString();
}

function addUtcDays(isoStamp: string, days: number): string {
  return new Date(Date.parse(isoStamp) + days * 86400000).toISOString();
}

function optionalText(value: unknown, label: string, max: number): string | null {
  if (value == null || value === '') return null;
  if (typeof value !== 'string') {
    throw new GradedPicksError(`${label} must be text`);
  }
  const trimmed = value.trim();
  if (!trimmed) return null;
  if (trimmed.length > max || /[\u0000-\u001f]/.test(trimmed)) {
    throw new GradedPicksError(`${label} is not a valid filter`);
  }
  return trimmed;
}

export function parseGradedFilters(body: Record<string, unknown>): GradedFilters {
  const resultRaw = optionalText(body.result, 'Result', 16);
  if (resultRaw && !RESULTS.includes(resultRaw as PickResult)) {
    throw new GradedPicksError('Result must be win, loss, push, or void');
  }
  const kindRaw = optionalText(body.kind, 'Kind', 16);
  if (kindRaw && !KINDS.includes(kindRaw as PickKind)) {
    throw new GradedPicksError('Kind must be single or parlay');
  }
  const sport = optionalText(body.sport, 'Sport', 64);
  const bookieRaw = optionalText(body.bookie_id, 'Group', 64);
  if (bookieRaw && !UUID.test(bookieRaw)) {
    throw new GradedPicksError('Group must be a group id');
  }
  const fromRaw = optionalText(body.from, 'From', 10);
  const toRaw = optionalText(body.to, 'To', 10);
  const from = fromRaw ? dayStartUtc(fromRaw) : null;
  const to = toRaw ? dayStartUtc(toRaw) : null;
  if (fromRaw && !from) throw new GradedPicksError('From must be a YYYY-MM-DD date');
  if (toRaw && !to) throw new GradedPicksError('To must be a YYYY-MM-DD date');
  if (from && to && from > to) throw new GradedPicksError('From is after to');

  let page = 1;
  if (body.page != null && body.page !== '') {
    const n = typeof body.page === 'number' ? body.page : Number(body.page);
    if (!Number.isInteger(n) || n < 1 || n > 10000) {
      throw new GradedPicksError('Page is out of range');
    }
    page = n;
  }

  return {
    includeTest: body.include_test === true,
    from,
    to: to ? addUtcDays(to, 1) : null,
    result: (resultRaw as PickResult | null) ?? null,
    sport,
    bookieId: bookieRaw ? bookieRaw.toLowerCase() : null,
    kind: (kindRaw as PickKind | null) ?? null,
    flagsOnly: body.flags_only === true,
    page,
  };
}

export function gradedQueryArgs(filters: GradedFilters): unknown[] {
  return [filters.includeTest, filters.sport, filters.bookieId, filters.kind];
}

function utcMidnight(now: Date): number {
  return Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate());
}

function inRange(ms: number, filters: GradedFilters): boolean {
  if (filters.from && ms < Date.parse(filters.from)) return false;
  if (filters.to && ms >= Date.parse(filters.to)) return false;
  return true;
}

function emptySummary(ungraded: number): GradedSummary {
  return {
    graded_today: 0,
    graded_last_7d: 0,
    wins: 0,
    losses: 0,
    pushes: 0,
    voids: 0,
    payout: 0,
    flagged: 0,
    flag_counts: blankFlagCounts(),
    ungraded_past_final: ungraded,
  };
}

function summarize(
  tickets: Classified[],
  filters: GradedFilters,
  now: Date,
  ungraded: number,
): { summary: GradedSummary; listed: GradedTicketView[] } {
  const todayStart = utcMidnight(now);
  const tomorrow = todayStart + 86400000;
  const weekStart = now.getTime() - 7 * 86400000;
  const summary = emptySummary(ungraded);
  const listed: GradedTicketView[] = [];
  let payoutCents = 0;

  for (const ticket of tickets) {
    if (filters.result && ticket.view.result !== filters.result) continue;
    const resulted = ticket.view;
    if (ticket.gradedAtMs >= todayStart && ticket.gradedAtMs < tomorrow) summary.graded_today++;
    if (ticket.gradedAtMs >= weekStart) summary.graded_last_7d++;
    if (!inRange(ticket.gradedAtMs, filters)) continue;

    if (resulted.result === 'win') summary.wins++;
    else if (resulted.result === 'loss') summary.losses++;
    else if (resulted.result === 'push') summary.pushes++;
    else if (resulted.result === 'void') summary.voids++;
    const contributed = resulted.posted_amount != null ? resulted.posted_amount : (resulted.payout ?? 0);
    payoutCents += toCents(contributed);
    if (resulted.flags.length) {
      summary.flagged++;
      for (const item of resulted.flags) summary.flag_counts[item.code]++;
    }
    if (!filters.flagsOnly || resulted.flags.length) listed.push(resulted);
  }

  summary.payout = fromCents(payoutCents);
  return { summary, listed };
}

function pageOf<T>(rows: T[], page: number): { rows: T[]; page: number; pages: number; total: number } {
  const total = rows.length;
  const pages = Math.max(1, Math.ceil(total / PAGE_SIZE));
  const current = Math.min(page, pages);
  const start = (current - 1) * PAGE_SIZE;
  return { rows: rows.slice(start, start + PAGE_SIZE), page: current, pages, total };
}

function sportsFrom(rows: Record<string, unknown>[]): string[] {
  const sports = new Set<string>();
  for (const row of rows) {
    const sport = text(row.sport);
    if (sport) sports.add(sport);
  }
  return [...sports].sort((a, b) => a.localeCompare(b));
}

function countOf(rows: Record<string, unknown>[]): number {
  const raw = rows[0]?.count;
  const n = typeof raw === 'number' ? raw : Number(raw);
  return Number.isFinite(n) ? n : 0;
}

export async function fetchGradedAdmin(
  query: SqlQuery,
  body: Record<string, unknown>,
  now: Date,
  mode: 'graded' | 'ungraded',
): Promise<Record<string, unknown>> {
  const filters = parseGradedFilters(body);
  const args = gradedQueryArgs(filters);
  const sports = sportsFrom(await query(GRADED_SPORTS_SQL, [filters.includeTest]));

  if (mode === 'ungraded') {
    const raw = await query(UNGRADED_PAST_FINAL_SQL, args);
    const rows = raw.map(classifyUngraded);
    const paged = pageOf(rows, filters.page);
    return {
      view: 'ungraded_past_final',
      mode: 'ungraded',
      read_only: true,
      rows: paged.rows,
      total: paged.total,
      page: paged.page,
      pages: paged.pages,
      page_size: PAGE_SIZE,
      truncated: raw.length >= MAX_UNGRADED,
      sports,
      groups: [],
    };
  }

  const raw = await query(GRADED_PICKS_SQL, args);
  const ungradedRows = await query(UNGRADED_PAST_FINAL_COUNT_SQL, args);
  const tickets = raw
    .map(classifyTicket)
    .filter((ticket): ticket is Classified => ticket != null)
    .sort((a, b) => b.gradedAtMs - a.gradedAtMs || (a.view.ticket_id < b.view.ticket_id ? 1 : -1));
  const { summary, listed } = summarize(tickets, filters, now, countOf(ungradedRows));
  const paged = pageOf(listed, filters.page);
  return {
    view: 'graded_picks',
    mode: 'graded',
    read_only: true,
    rows: paged.rows,
    total: paged.total,
    page: paged.page,
    pages: paged.pages,
    page_size: PAGE_SIZE,
    truncated: raw.length >= MAX_TICKETS,
    summary,
    sports,
    groups: [],
  };
}
