-- ============================================================================
-- G1 review only. Do not run the correction section until the SELECT has
-- been read. This file is not a migration and must not be applied with
-- supabase db push.
--
-- Root cause: gradeSpreadBet / gradeTeamTotalBet read the first number in
-- bets.side. "Philadelphia 76ers -1.5" was graded as a spread of +76, so
-- 98 + 76 beat Atlanta's 107 and a lost away favorite was stored as a win.
-- The line is the last number. "Over 226.5" has only one number, which is
-- why the total on the same game graded correctly.
--
-- Run the SELECT in the SQL editor. As of 2026-12-09 it returns four graded
-- spreads. Only 663829af-366d-4bcc-a795-7549b788b680 changes (win → loss).
-- The three 76ers -10.5 bets were wins under both the bad parser and the
-- real line (76ers won 135-114 and covered -10.5). Do not touch those.
-- ============================================================================

-- ---------------------------------------------------------------------------
-- SELECT. Safe to run. Writes nothing.
-- ---------------------------------------------------------------------------
WITH numbered AS (
    SELECT
        b.id,
        b.ticket_id,
        b.market,
        b.side,
        b.odds,
        b.stake,
        b.status,
        b.grade_result,
        b.is_parlay,
        b.player_id,
        b.bookie_id,
        e.home_team,
        e.away_team,
        e.home_score,
        e.away_score,
        e.final_score,
        e.status AS event_status,
        substring(b.side FROM '-?[0-9]+\.?[0-9]*') AS first_num,
        (regexp_match(b.side, '(-?[0-9]+\.?[0-9]*)[^0-9]*$'))[1] AS last_num
    FROM bets b
    JOIN events e ON lower(e.id::text) = lower(b.event_id)
    WHERE b.market IN ('spread', 'spreads', 'alternate_spread', 'team_total', 'team_totals')
      AND b.grade_result IS NOT NULL
      AND e.home_score IS NOT NULL
      AND e.away_score IS NOT NULL
),
graded AS (
    SELECT
        n.*,
        (n.last_num)::numeric AS line,
        CASE
            WHEN position(lower(n.home_team) IN lower(n.side)) > 0 THEN true
            ELSE false
        END AS picked_home
    FROM numbered n
    WHERE n.first_num IS DISTINCT FROM n.last_num
),
scored AS (
    SELECT
        g.*,
        CASE WHEN g.picked_home THEN g.home_score ELSE g.away_score END AS picked_score,
        CASE WHEN g.picked_home THEN g.away_score ELSE g.home_score END AS other_score
    FROM graded g
)
SELECT
    id,
    ticket_id,
    is_parlay,
    market,
    side,
    odds,
    stake,
    status,
    grade_result AS stored_result,
    CASE
        WHEN market IN ('team_total', 'team_totals') THEN
            CASE
                WHEN lower(side) LIKE '%over%' AND picked_score > line THEN 'win'
                WHEN lower(side) LIKE '%over%' AND picked_score < line THEN 'loss'
                WHEN lower(side) LIKE '%under%' AND picked_score < line THEN 'win'
                WHEN lower(side) LIKE '%under%' AND picked_score > line THEN 'loss'
                WHEN picked_score = line THEN 'push'
                ELSE 'review'
            END
        ELSE
            CASE
                WHEN picked_score + line > other_score THEN 'win'
                WHEN picked_score + line < other_score THEN 'loss'
                ELSE 'push'
            END
    END AS correct_result,
    first_num AS parser_bug_read_this,
    line AS actual_line,
    home_team,
    away_team,
    final_score,
    player_id,
    bookie_id
FROM scored
ORDER BY (grade_result IS DISTINCT FROM (
    CASE
        WHEN market IN ('team_total', 'team_totals') THEN
            CASE
                WHEN lower(side) LIKE '%over%' AND picked_score > line THEN 'win'
                WHEN lower(side) LIKE '%over%' AND picked_score < line THEN 'loss'
                WHEN lower(side) LIKE '%under%' AND picked_score < line THEN 'win'
                WHEN lower(side) LIKE '%under%' AND picked_score > line THEN 'loss'
                WHEN picked_score = line THEN 'push'
                ELSE 'review'
            END
        ELSE
            CASE
                WHEN picked_score + line > other_score THEN 'win'
                WHEN picked_score + line < other_score THEN 'loss'
                ELSE 'push'
            END
    END
)) DESC, id;

-- ---------------------------------------------------------------------------
-- CORRECTION. Review the SELECT first. Do not run this until that result
-- shows exactly one row whose stored_result differs from correct_result,
-- and that row is the single below.
--
-- What it does, and only for that bet:
--   override_grade_tx reverses the false win (ledger -0.95, "Bet won")
--   and sets the bet back to graded / loss. It does not post the loss.
--   settle_bet_tx then posts the loss: amount = stake (+1.00), "Bet lost".
-- Net on the internal balance (positive = member owes the organizer):
--   reversal +0.95, then loss +1.00. The member goes from being owed $0.95
--   to owing the $1 stake.
--
-- The three 76ers -10.5 rows are not in here. Their stored win is correct.
-- A parlay leg is not in here. None of them change result.
--
-- Run as postgres in the SQL editor (session_user postgres passes the
-- service_role guard). One transaction. If override_grade_tx returns
-- success false, the whole transaction raises and nothing is written.
-- ============================================================================

/*
BEGIN;

DO $g1$
DECLARE
    v_bet uuid := '663829af-366d-4bcc-a795-7549b788b680';
    v_override jsonb;
    v_settle jsonb;
BEGIN
    IF NOT EXISTS (
        SELECT 1 FROM bets
        WHERE id = v_bet
          AND market = 'spread'
          AND side = 'Philadelphia 76ers -1.5'
          AND grade_result = 'win'
          AND status = 'settled'
          AND is_parlay = false
    ) THEN
        RAISE EXCEPTION 'G1: bet % is not the settled win this correction expects', v_bet;
    END IF;

    v_override := override_grade_tx(
        v_bet,
        NULL,
        'loss',
        'G1: spread line is the last number in the side, not 76 from 76ers. PHI 98, ATL 107, -1.5 is a loss.',
        'g1-override-663829af'
    );
    IF COALESCE((v_override->>'success')::boolean, false) IS NOT TRUE THEN
        RAISE EXCEPTION 'G1: override_grade_tx failed: %', v_override;
    END IF;

    v_settle := settle_bet_tx(
        v_bet,
        NULL,
        'g1-settle-663829af',
        'manual'
    );
    IF COALESCE((v_settle->>'success')::boolean, false) IS NOT TRUE THEN
        RAISE EXCEPTION 'G1: settle_bet_tx failed: %', v_settle;
    END IF;

    RAISE NOTICE 'G1 corrected % override=% settle=%', v_bet, v_override, v_settle;
END
$g1$;

COMMIT;
*/
