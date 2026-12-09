import type { SupabaseClient } from 'https://esm.sh/@supabase/supabase-js@2';

/**
 * Price guardrails, shared by submit_bet, submit_bets and submit_parlay.
 *
 * These three functions previously each carried their own copy of this logic.
 * The copies had already begun to drift (comment-only at the time this was
 * extracted, but drift nonetheless), and a single behavioural change had to be
 * made in three places to be correct in one — which is how a guard ends up
 * enforced on singles and not on parlays.
 */

/**
 * Which of these markets are superseded?
 *
 * A shared moneyline, spread or total is one row per event (migration 064,
 * planSharedMainLine). It used to be keyed event + type + LINE VALUE, so a
 * spread moving -3 -> -3.5 INSERTED a new row and left the old one behind —
 * still bettable, frozen at a stale price, and passing a pure odds comparison
 * because its odds genuinely are what that row says. Rows already piled up
 * still give themselves away by trailing the newest bettable sibling.
 *
 * MAIN LINES ONLY. Alternate spreads, alternate totals, team totals, props,
 * and outrights are all distinct markets keyed by their line value or outcome
 * — a -3 and a -3.5 alternate spread are two separate offerings, not two
 * versions of the same thing. If sync_games inserts a new alternate line,
 * the older ones are still valid. Passing those IDs to the SQL function would
 * make the most recently synced sibling (same type) mark all older siblings
 * superseded, breaking every alternate submission as soon as one new line is
 * added to the feed.
 *
 * "Its own kind" is the part that took two goes to get right. The first version
 * compared against events.last_odds_update, which only the odds pipeline writes
 * — so once props and futures arrived, each on its own cadence, that one
 * timestamp no longer described them. In production it refused all 705 outright
 * markets, and would have refused every player prop as soon as a game came
 * within the auto-refresh window. Comparing against SIBLINGS (same event, same
 * type) asks the right question and hard-codes no cadence at all.
 *
 * The work happens in superseded_market_ids() (migration 048/070) so the window
 * function has one definition instead of a copy in each submit endpoint.
 *
 * Fails OPEN: any error resolves to "nothing superseded", because a monitoring
 * blip must not become a betting outage. The price guardrail below still bounds
 * what can be submitted.
 */
export async function supersededMarketIds(
  client: SupabaseClient,
  markets: Array<{ id: string; type: string | null }>,
): Promise<Set<string>> {
  // Only main lines participate in the "one stable row" constraint. For all
  // other types (alternate_spread, alternate_total, team_total, player_prop,
  // outright) each row is an independent market; there is no "newest sibling"
  // that makes the others obsolete.
  const mainLineIds = [
    ...new Set(
      markets
        .filter((m) => m.type === 'moneyline' || m.type === 'spread' || m.type === 'total')
        .map((m) => m.id)
        .filter(Boolean),
    ),
  ];
  if (mainLineIds.length === 0) return new Set();
  const { data, error } = await client.rpc('superseded_market_ids', { p_market_ids: mainLineIds });
  if (error) {
    console.error('superseded_market_ids failed, allowing through:', error);
    return new Set();
  }
  return new Set(
    ((data ?? []) as { market_id: string }[])
      .map((r) => r.market_id?.toLowerCase())
      .filter(Boolean),
  );
}

/**
 * American odds -> decimal payout multiplier, so two prices can be compared on
 * one scale. Higher is always better for the member.
 */
export function americanToDecimal(odds: number): number {
  return odds > 0 ? 1 + odds / 100 : 1 + 100 / Math.abs(odds);
}

/**
 * Is `submitted` a better price for the member than `current`?
 *
 * Phase 1 of the line-change guardrails is deliberately one-sided: a bet is
 * refused only when the member would get a BETTER price than the one currently
 * offered. Taking the same or a worse price is allowed through, so a line
 * moving against a member never turns into a failed submission on a client that
 * cannot yet explain why. See tasks/prd-line-change-guardrails.md.
 *
 * Without this the server stored whatever odds the request contained, so any
 * price at all could be submitted — a coin flip at +5000 would have been
 * accepted and paid.
 */
export function isBetterForMember(submitted: number, current: number): boolean {
  const EPSILON = 0.001; // absorbs float noise, not a real tolerance
  return americanToDecimal(submitted) > americanToDecimal(current) + EPSILON;
}
