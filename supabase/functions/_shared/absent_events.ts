/**
 * What to do with an upcoming event that this sync did not see in the feed.
 *
 * A sport whose fetch failed (429, timeout, non-200) is unknown, not empty.
 * Retiring its markets on that run takes alternate spreads, team totals and
 * props off the board, and they used to stay off after the sport came back.
 * Only a sport that returned a real payload is judged.
 */

export const NO_ODDS_RETIRE_MS = 8 * 60 * 60 * 1000;

/**
 * Rows the absent-event retire flips, and that a returning event must turn
 * bettable again. Main lines are restored by planSharedMainLine. Player
 * props have their own feed and are not retired here.
 */
export const ABSENT_RESTORE_TYPES = [
  'alternate_spread',
  'alternate_total',
  'team_total',
  'odd_even',
] as const;

export type AbsentAction = 'skip' | 'present' | 'mark' | 'retire';

export function absentEventAction(input: {
  sportKey: string | null;
  successfulSports: ReadonlySet<string>;
  externalId: string;
  fetchedExternalIds: ReadonlySet<string>;
  status: string;
  awayTeam: string | null;
  startTimeMs: number;
  nowMs: number;
  noOddsSince: string | null;
  retireAfterMs?: number;
}): AbsentAction {
  if (
    input.status === 'final' ||
    input.status === 'canceled' ||
    input.awayTeam === 'Outright' ||
    !(input.startTimeMs >= input.nowMs)
  ) {
    return 'skip';
  }
  // Failed fetch, or a league this run did not ask for. Unknown, not missing.
  if (!input.sportKey || !input.successfulSports.has(input.sportKey)) return 'skip';
  if (input.fetchedExternalIds.has(input.externalId)) return 'present';
  if (input.noOddsSince == null) return 'mark';
  const absentMs = input.nowMs - Date.parse(input.noOddsSince);
  const limit = input.retireAfterMs ?? NO_ODDS_RETIRE_MS;
  if (Number.isFinite(absentMs) && absentMs >= limit) return 'retire';
  return 'skip';
}
