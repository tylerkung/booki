/**
 * Final-score sanity checks.
 *
 * The Odds API occasionally returns completed=true with partial scores —
 * observed as 22-21 for a basketball game whose real final was 97-70. Once
 * a game is finalized the score is never re-fetched, so a bad score
 * persists and grades every pick on that game incorrectly.
 *
 * The check is intentionally narrow: basketball is the only sport where
 * "completed" partial scores cause false grading (football 0-0, 3-0 are
 * real finals; baseball 0-0 means the game ended without a natural
 * conclusion; soccer 0-0 is routine). Flag and skip finalization when
 * BOTH team scores look like a single-quarter or first-half reading.
 *
 * Returns null when the score looks fine. Returns a human-readable
 * warning string when finalization should be deferred.
 */
export function implausibleFinalScore(
  sport: string | null | undefined,
  homeScore: number | null,
  awayScore: number | null,
): string | null {
  if (homeScore === null || awayScore === null) return null;
  const s = (sport ?? '').toLowerCase();

  // Basketball: regulation NBA ends ~200 total pts, NCAAB ~150 total pts.
  // A final where EITHER team is below 40 is basically impossible unless
  // the game was stopped before halftime (injury, postponement). Partial
  // scores reach that range every first quarter and are never final.
  if (s === 'basketball') {
    if (homeScore < 40 || awayScore < 40) {
      return (
        `basketball final ${homeScore}-${awayScore} is implausibly low ` +
        `(looks like a partial score); deferring finalization`
      );
    }
  }

  return null;
}
