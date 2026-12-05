-- ============================================================================
-- 069 — events.no_odds_since
--
-- Tracks the first time sync_games found an upcoming event in the database
-- but not in the Odds API response. If the event stays absent for 2+ runs
-- (~8 hours), sync_games sets its non-held markets to bettable=false so the
-- board shows "Off the board" rather than a stale price.
--
-- Column is reset to NULL the moment odds return for the event.
-- Outrights are exempt — a missing futures feed is normal off-season.
-- ============================================================================

ALTER TABLE events
    ADD COLUMN IF NOT EXISTS no_odds_since TIMESTAMPTZ DEFAULT NULL;
