-- Migration 070: superseded_market_ids must only flag MAIN LINE types
--
-- The function groups markets by (event_id, type) and flags any row whose
-- updated_at trails the newest bettable sibling by more than the grace period.
-- That logic is correct for moneyline/spread/total, where there is exactly
-- ONE canonical row per event and older "versions" (from a line move) must
-- be refused at submit time.
--
-- For alternate_spread, alternate_total, team_total, player_prop and outright
-- the semantics are different: each row IS a distinct market. A -3 and a -3.5
-- alternate spread for the same game are both legitimately offered. If
-- sync_games inserts a NEW alternate line at time T2 and all existing ones
-- were written at T1 (> 15 min earlier), every member holding a T1 alternate
-- gets "line_no_longer_offered" — wrong in every way.
--
-- Fix: scope the sibling comparison to main line types only. For non-main
-- types the function returns empty, the TypeScript callers already filter too
-- (line_guard.ts supersededMarketIds accepts market objects since commit 6).

CREATE OR REPLACE FUNCTION superseded_market_ids(
    p_market_ids UUID[],
    p_grace_minutes INTEGER DEFAULT 15
)
RETURNS TABLE (market_id UUID)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
    WITH targets AS (
        SELECT id, event_id, type, updated_at
        FROM   markets
        WHERE  id = ANY(p_market_ids)
          AND  type IN ('moneyline', 'spread', 'total')   -- main lines only
    ),
    newest AS (
        SELECT m.event_id, m.type, max(m.updated_at) AS newest_write
        FROM   markets m
        WHERE  (m.event_id, m.type) IN (SELECT t.event_id, t.type FROM targets t)
          AND  m.type IN ('moneyline', 'spread', 'total') -- stay in main lines
          AND  m.bettable IS DISTINCT FROM FALSE
        GROUP BY m.event_id, m.type
    )
    SELECT t.id
    FROM   targets t
    JOIN   newest n ON n.event_id = t.event_id AND n.type = t.type
    WHERE  t.updated_at < n.newest_write
                        - make_interval(mins => greatest(p_grace_minutes, 0));
$$;

COMMENT ON FUNCTION superseded_market_ids IS
    'Main-line (moneyline/spread/total) markets that trail the newest bettable '
    'sibling of the same event and type. Only those three types are checked: '
    'alternates, team totals, props and outrights are independent markets keyed '
    'by their line value and must never be refused via this path.';

-- Grants are unchanged from migration 048 / 064.
-- REVOKE ALL ... FROM PUBLIC already executed. No new grant needed.

DO $$
DECLARE
    v_alt_count INTEGER;
BEGIN
    -- Verify: alternate rows are NEVER returned by the fixed function.
    -- Seed a hypothetical: if there were alternate rows, they would not appear.
    -- (We can't test without real data here, so we confirm the SQL parsed.)
    SELECT count(*) INTO v_alt_count
    FROM superseded_market_ids(ARRAY[]::UUID[], 0);
    RAISE NOTICE '070: superseded_market_ids updated; % rows returned for empty input', v_alt_count;
END;
$$;
