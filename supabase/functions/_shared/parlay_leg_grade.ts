/**
 * Grade a parlay leg that an early loss already settled.
 *
 * decideParlay / settle_parlay_tx settle a multi-pick as soon as one leg
 * loses. mark_ticket_settled then sets every non-void leg to status
 * 'settled' and does not write grade_result. The score and prop graders
 * only read status 'accepted', so the unfinished legs never get a result.
 *
 * Those legs are graded here, and only here, after the ticket has a
 * settlement. The write sets grade_result and updated_at. Status stays
 * 'settled', so settleReadyParlays does not pick the ticket up again and
 * no ledger row is inserted. A winning ticket and a loss whose every leg
 * was graded first never reach this path: their legs already have a
 * grade_result when they settle.
 *
 * The auto graders do not emit a per-leg audit for a parlay leg. This
 * write matches that. Manual grade_bet emits its existing 'grade' audit
 * and still does not call a settlement RPC.
 *
 * The stored final is confirmed with ESPN before gradeBet runs. A mismatch,
 * an unreachable scoreboard, or a game that cannot be matched leaves the
 * leg ungraded. This path still does not touch the ledger.
 */

import type { SupabaseClient } from 'https://esm.sh/@supabase/supabase-js@2';
import { confirmStoredFinal, type EspnConfirmDeps } from './espn_score.ts';
import { gradeBet, isDeferredMarket, type GradeResult } from './grading.ts';
import { decideParlay, type ParlayLegState } from './parlay_settle.ts';

export type LegGradeResult = 'win' | 'loss' | 'push' | 'void';

export interface ParlayLegIdentity {
  is_parlay?: boolean | null;
  status?: string | null;
  grade_result?: string | null;
}

/** A leg mark_ticket_settled closed before its own game was graded. */
export function isUngradedSettledParlayLeg(leg: ParlayLegIdentity): boolean {
  return leg.is_parlay === true
    && leg.status === 'settled'
    && (leg.grade_result == null || leg.grade_result === '');
}

/**
 * The only columns this path sets. Status is absent on purpose: flipping
 * it to 'graded' or 'void' would put the ticket back in settleReadyParlays.
 */
export function settledParlayLegPatch(result: LegGradeResult, now: string): {
  grade_result: LegGradeResult;
  updated_at: string;
} {
  return { grade_result: result, updated_at: now };
}

/** Score graders write win, loss, or push. Deferred and manual stay null. */
export function scoreResultForSettledLeg(result: GradeResult | string): LegGradeResult | null {
  if (result === 'win' || result === 'loss' || result === 'push') return result;
  return null;
}

/** Props can also void when the final box score has no statline. Pending stays open. */
export function propResultForSettledLeg(result: string): LegGradeResult | null {
  if (result === 'win' || result === 'loss' || result === 'push' || result === 'void') return result;
  return null;
}

/**
 * Fill grade_result on one settled parlay leg. The filters are the guard:
 * a leg that is not a settled parlay, or that already has a result, is
 * not updated. This function does not insert a ledger row and does not
 * call settle_parlay_tx or settle_bet_tx.
 */
export async function writeSettledParlayLegResult(
  client: SupabaseClient,
  betId: string,
  result: LegGradeResult,
  now: string = new Date().toISOString(),
): Promise<{ wrote: boolean; error: string | null }> {
  const patch = settledParlayLegPatch(result, now);
  const { data, error } = await client
    .from('bets')
    .update(patch)
    .eq('id', betId)
    .eq('is_parlay', true)
    .eq('status', 'settled')
    .is('grade_result', null)
    .select('id, status, grade_result')
    .maybeSingle();

  if (error) {
    const message = typeof error.message === 'string' ? error.message : String(error);
    return { wrote: false, error: message };
  }
  return { wrote: data != null, error: null };
}

interface SettledScoreLeg {
  id: string;
  event_id: string;
  market: string | null;
  side: string | null;
  bookie_id: string;
  is_parlay?: boolean | null;
  status?: string | null;
  grade_result?: string | null;
}

interface FinalEventRow {
  id: string;
  home_team: string;
  away_team: string;
  home_score: number | string | null;
  away_score: number | string | null;
  status?: string | null;
  sport?: string | null;
  league?: string | null;
  start_time?: string | null;
}

/**
 * Grade every settled parlay leg that still has no result and whose event
 * is final with both scores. Props and futures are left for their own
 * jobs. respectManual matches auto_refresh_games' catch-up: an organizer
 * who grades by hand is not overwritten. refresh_live_scores does not
 * check that flag for accepted bets, and it does not check it here either.
 */
export async function gradeSettledParlayLegsFromScores(
  client: SupabaseClient,
  options?: { respectManual?: boolean; espn?: EspnConfirmDeps },
): Promise<{ graded: number; skipped: number }> {
  const { data: legs, error } = await client
    .from('bets')
    .select('id, event_id, market, side, bookie_id, is_parlay, status, grade_result')
    .eq('is_parlay', true)
    .eq('status', 'settled')
    .is('grade_result', null);

  if (error) {
    console.error('Settled parlay legs: could not read bets:', error.message);
    return { graded: 0, skipped: 0 };
  }
  if (!legs || legs.length === 0) return { graded: 0, skipped: 0 };

  const scoreLegs = (legs as SettledScoreLeg[]).filter((leg) => !isDeferredMarket(leg.market));
  let skipped = legs.length - scoreLegs.length;
  if (scoreLegs.length === 0) return { graded: 0, skipped };

  let candidates = scoreLegs;
  if (options?.respectManual) {
    const bookieIds = [...new Set(scoreLegs.map((leg) => leg.bookie_id).filter(Boolean))];
    const { data: bookies, error: bookieError } = await client
      .from('bookies')
      .select('id, manual_bet_grading')
      .in('id', bookieIds);
    if (bookieError) {
      console.error('Settled parlay legs: could not read manual grading flags:', bookieError.message);
      return { graded: 0, skipped: skipped + scoreLegs.length };
    }
    const manual = new Set((bookies ?? []).filter((bookie) => bookie.manual_bet_grading).map((bookie) => bookie.id));
    const held = scoreLegs.filter((leg) => manual.has(leg.bookie_id));
    skipped += held.length;
    for (const leg of held) {
      console.log(`Settled parlay leg ${leg.id}: organizer grades manually; left without a result`);
    }
    candidates = scoreLegs.filter((leg) => !manual.has(leg.bookie_id));
  }

  if (candidates.length === 0) return { graded: 0, skipped };

  const eventIds = [...new Set(candidates.map((leg) => leg.event_id).filter(Boolean))];
  const { data: events, error: eventsError } = await client
    .from('events')
    .select('id, home_team, away_team, home_score, away_score, status, sport, league, start_time')
    .in('id', eventIds)
    .eq('status', 'final')
    .not('home_score', 'is', null)
    .not('away_score', 'is', null);

  if (eventsError) {
    console.error('Settled parlay legs: could not read events:', eventsError.message);
    return { graded: 0, skipped: skipped + candidates.length };
  }

  const byId = new Map<string, FinalEventRow>();
  for (const event of (events ?? []) as FinalEventRow[]) {
    byId.set(String(event.id).toLowerCase(), event);
  }

  const espn: EspnConfirmDeps = {
    fetch: options?.espn?.fetch,
    cache: options?.espn?.cache ?? new Map(),
  };

  let graded = 0;
  for (const leg of candidates) {
    const event = byId.get(String(leg.event_id).toLowerCase());
    if (!event || event.home_score == null || event.away_score == null) {
      skipped++;
      continue;
    }
    const homeScore = Number(event.home_score);
    const awayScore = Number(event.away_score);
    if (!Number.isFinite(homeScore) || !Number.isFinite(awayScore)) {
      skipped++;
      continue;
    }
    const confirmed = await confirmStoredFinal({
      id: event.id,
      sport: event.sport ?? null,
      league: event.league ?? null,
      homeTeam: event.home_team,
      awayTeam: event.away_team,
      homeScore,
      awayScore,
      startTime: event.start_time ?? null,
    }, espn);
    if (confirmed.action === 'skip') {
      console.warn(confirmed.warning);
      skipped++;
      continue;
    }
    if (isDeferredMarket(leg.market)) {
      skipped++;
      continue;
    }

    const outcome = gradeBet(
      { id: leg.id, market: leg.market ?? '', side: leg.side ?? '' },
      {
        homeScore,
        awayScore,
        homeTeam: event.home_team,
        awayTeam: event.away_team,
      },
    );
    const result = scoreResultForSettledLeg(outcome.result);
    if (!result) {
      console.log(`Settled parlay leg ${leg.id}: ${outcome.gradeDetails}`);
      skipped++;
      continue;
    }

    const written = await writeSettledParlayLegResult(client, leg.id, result);
    if (written.error) {
      console.error(`Settled parlay leg ${leg.id} was not graded:`, written.error);
      skipped++;
      continue;
    }
    if (!written.wrote) {
      skipped++;
      continue;
    }
    graded++;
    console.log(`Graded settled parlay leg ${leg.id}: ${result} (ticket settlement unchanged)`);
  }

  return { graded, skipped };
}

export interface TicketLegModel extends ParlayLegState {
  id: string;
  is_parlay: boolean;
}

export interface TicketModel {
  stake: number;
  legs: TicketLegModel[];
  ledger: { amount: number; type: 'settlement' }[];
}

/**
 * The settlement half of settle_parlay_tx, without a database.
 * One ledger row, then every non-void leg becomes 'settled' with its
 * grade_result left as it was. A second call is the idempotent return:
 * no new row, amounts unchanged.
 */
export function settleParlayOnce(ticket: TicketModel): 'settled' | 'wait' | 'idempotent' {
  if (ticket.ledger.length > 0) return 'idempotent';
  const decision = decideParlay(ticket.stake, ticket.legs);
  if (decision.action !== 'settle' || decision.amount == null) return 'wait';
  ticket.ledger.push({ amount: decision.amount, type: 'settlement' });
  for (const leg of ticket.legs) {
    if (leg.status !== 'void' && leg.status !== 'settled') {
      leg.status = 'settled';
    }
  }
  return 'settled';
}

/**
 * The later grade of one unfinished leg. Returns false when the leg is
 * not an ungraded settled parlay leg, so an already-graded win is not
 * overwritten. Never appends to ticket.ledger and never changes status.
 */
export function gradeSettledLegInPlace(
  ticket: TicketModel,
  legId: string,
  result: LegGradeResult,
): boolean {
  const leg = ticket.legs.find((candidate) => candidate.id === legId);
  if (!leg || !isUngradedSettledParlayLeg(leg)) return false;
  const before = ticket.ledger.map((row) => ({ amount: row.amount, type: row.type }));
  const patch = settledParlayLegPatch(result, '1970-01-01T00:00:00.000Z');
  leg.grade_result = patch.grade_result;
  if (leg.status !== 'settled') {
    throw new Error('grading a settled parlay leg changed its status');
  }
  if (ticket.ledger.length !== before.length
    || ticket.ledger.some((row, index) => row.amount !== before[index].amount || row.type !== before[index].type)) {
    throw new Error('grading a settled parlay leg changed the ledger');
  }
  return true;
}
