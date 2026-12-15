-- ============================================================================
-- Migration 071: backfill grade_result on early-lost parlay legs
--
-- NOT APPLIED. Tyler applies this file manually after merge.
-- Do not run it from CI, from a deploy script, or as part of supabase db
-- push. Paste it into the SQL editor in one session when you mean to.
--
-- What it writes
-- --------------
-- bets.grade_result and bets.updated_at only. The rows are parlay legs
-- (is_parlay) that are already status 'settled', still have grade_result
-- NULL, and whose event is final with both scores present. The result is
-- computed from those scores with the same rules as gradeBet
-- (supabase/functions/_shared/grading.ts): the line is the last number in
-- the side, home is matched before away, a tie is a push, an unparseable
-- spread or total is a push, and props / futures / unknown markets are
-- left NULL.
--
-- It does not INSERT, UPDATE, or DELETE ledger_entries, settlement_events,
-- or balances. The ticket's existing settlement stays as it is.
-- Re-running is safe: grade_result IS NULL is required, and the preflight
-- accepts a known leg that already holds the expected result.
--
-- Expected results (23 legs, as of 2026-12-15)
-- ---------------------------------------------
-- 12 losses, 9 wins, 2 pushes. A reviewer can check these ids after the
-- preflight. If any of them exist and the computed result differs, the
-- preflight raises and the UPDATE below has not run yet.
--
--   30183d33-15a9-4a4e-aa5c-14a8a9763920  loss   moneyline  Philadelphia Eagles, Colts 27 @ Eagles 0
--   e1a4ab3d-5cd1-4e6a-86a5-f2ce30a18174  loss   moneyline  Los Angeles Rams, Chiefs 17 @ Rams 10
--   f5df721b-b950-495e-b71e-8c1a345f0946  push   moneyline  Pittsburgh Penguins, Penguins 1 @ Blues 1
--   62f2770d-c346-4dad-92d4-d1938cb26771  win    spread     Michigan Wolverines +2.5, Hurricanes 22 @ Wolverines 21
--   8cf80ab7-d960-4195-a8c5-cda9b2c13a4f  win    moneyline  Boston Celtics, Spurs 84 @ Celtics 94
--   a3ac548c-dbec-4d24-aa8a-a86b18825877  loss   spread     Detroit Red Wings -1.5, Rangers 4 @ Red Wings 3
--   d6abc1ca-7649-4dbe-aa6b-38be19a0a391  win    moneyline  Orlando Magic, Magic 42 @ Cavaliers 37
--   2a03b6cc-32c9-4c8c-8a21-b6edf0eb1c0e  loss   moneyline  Green Bay Packers, Packers 13 @ Rams 26
--   d72ce413-fb81-4128-a3f0-5ded7a0e80fe  win    moneyline  Buffalo Sabres, Rangers 1 @ Sabres 5
--   2a9b0724-65ab-4048-998c-9076bfe5972c  win    moneyline  Calgary Flames, Flames 2 @ Red Wings 1
--   eca3a6ed-7227-44e2-a158-30eb2e241b08  loss   moneyline  New York Islanders, Panthers 6 @ Islanders 3
--   1513eae2-3cf0-4d72-aa4a-7be446280302  loss   spread     Orlando Magic -6.5, Magic 89 @ Nets 85
--   e7b6b952-f01e-4ed5-9bdf-349291654c78  loss   total      Over 45.5, Falcons 0 @ Rockets 16
--   494f61a2-785c-4671-a2c4-e314c033538e  win    spread     Dallas Mavericks +8.5, Spurs 129 @ Mavericks 122
--   4c373c6c-3151-426f-a947-8457e8e0ad29  win    moneyline  San Jose Sharks, Sharks 3 @ Islanders 2
--   04e56870-d4f5-479a-9d7b-f6eb5d0bf131  push   moneyline  Philadelphia Flyers, Flyers 1 @ Maple Leafs 1
--   8878cfeb-cc50-4a62-928d-3d3fddcc5787  win    spread     Los Angeles Lakers +7.5, Lakers 58 @ Rockets 55
--   bfdfc97e-1562-4d1c-8920-5222266537c8  win    spread     Brooklyn Nets +9.5, Nets 89 @ Pistons 87
--   c436c5b5-83a1-4195-baba-3dfbbf81c586  loss   moneyline  Toronto Raptors, Raptors 90 @ Hornets 99
--   9ffb64bb-7c78-4229-a508-3fa28e34e998  loss   moneyline  Seattle Seahawks, Seahawks 17 @ 49ers 20
--   5305ab4f-1158-4873-b76b-10d39209a745  loss   total      Over 5.5, Blue Jackets 2 @ Lightning 2
--   7b27d69b-ab09-4681-992c-f3cf104dfd45  loss   moneyline  Charlotte Hornets, Knicks 112 @ Hornets 103
--   fa31f84f-6ed8-4342-819b-ed9cda81c49b  loss   spread     Pittsburgh Steelers -3.5, Steelers 16 @ Eagles 19
--
-- Left alone on 2026-12-15 (no score, or the game had not been played).
-- The WHERE clause keeps any leg in that state ungraded, including these:
--
--   1e53a5fe-54cc-4f5d-bc10-014c2ec99cfd  spread     Seattle Kraken +1.5, scores null
--   f926bac8-54fb-4eb1-8059-7fb8ddc92e01  spread     Philadelphia Eagles +8.5, scores null
--   2a5cf8b8-bb45-4576-b6fd-3401092129c1  moneyline  Phoenix Suns, scores null
--   7a800f20-133c-480d-8d3a-f8581f0ef3c2  total      Over 6.5, scores null
--   ff8145e5-1084-4990-819c-e48638c872de  moneyline  Chicago Blackhawks, scores null
--   65d0b609-5282-4a51-ad82-49464d7e0fa0  moneyline  Vancouver Canucks, scores null
--   007189e2-59e9-487a-a29d-ed621c1f28b7  total      Over 53.5, event still scheduled
-- ============================================================================

-- Session-local so PostgREST never exposes it. Dropped at the bottom.
-- The preflight and the UPDATE both call it, so they cannot drift apart.
CREATE OR REPLACE FUNCTION pg_temp.grade_score_leg(
    p_market text,
    p_side text,
    p_home numeric,
    p_away numeric,
    p_home_team text,
    p_away_team text
) RETURNS text
LANGUAGE plpgsql
IMMUTABLE
AS $fn$
DECLARE
    v_market text := lower(btrim(COALESCE(p_market, '')));
    v_side text := lower(COALESCE(p_side, ''));
    v_home boolean;
    v_picked numeric;
    v_other numeric;
    v_line numeric;
    v_combined numeric;
    v_over boolean;
    v_under boolean;
    v_odd boolean;
BEGIN
    -- isHomeTeamSide: home name wins if it appears, otherwise the bet is
    -- the away side (including when the side names neither team).
    v_home := position(lower(COALESCE(p_home_team, '')) IN v_side) > 0
              AND length(btrim(COALESCE(p_home_team, ''))) > 0;
    IF v_home THEN
        v_picked := p_home;
        v_other := p_away;
    ELSE
        v_picked := p_away;
        v_other := p_home;
    END IF;

    IF v_market IN ('moneyline', 'h2h') THEN
        IF v_picked > v_other THEN RETURN 'win'; END IF;
        IF v_picked < v_other THEN RETURN 'loss'; END IF;
        RETURN 'push';
    END IF;

    IF v_market IN ('spread', 'spreads', 'alternate_spread') THEN
        -- The line is the last number. "76ers -1.5" is -1.5, not 76.
        v_line := substring(COALESCE(p_side, '') FROM '(-?[0-9]+\.?[0-9]*)[^0-9]*$')::numeric;
        IF v_line IS NULL THEN RETURN 'push'; END IF;
        IF v_picked + v_line > v_other THEN RETURN 'win'; END IF;
        IF v_picked + v_line < v_other THEN RETURN 'loss'; END IF;
        RETURN 'push';
    END IF;

    IF v_market IN ('total', 'totals', 'over_under', 'alternate_total') THEN
        v_line := substring(COALESCE(p_side, '') FROM '(-?[0-9]+\.?[0-9]*)[^0-9]*$')::numeric;
        v_over := position('over' IN v_side) > 0;
        v_under := position('under' IN v_side) > 0;
        IF v_line IS NULL OR (NOT v_over AND NOT v_under) THEN RETURN 'push'; END IF;
        v_combined := p_home + p_away;
        IF v_combined > v_line THEN
            RETURN CASE WHEN v_over THEN 'win' ELSE 'loss' END;
        END IF;
        IF v_combined < v_line THEN
            RETURN CASE WHEN v_under THEN 'win' ELSE 'loss' END;
        END IF;
        RETURN 'push';
    END IF;

    IF v_market IN ('team_total', 'team_totals') THEN
        v_line := substring(COALESCE(p_side, '') FROM '(-?[0-9]+\.?[0-9]*)[^0-9]*$')::numeric;
        v_over := position('over' IN v_side) > 0;
        v_under := position('under' IN v_side) > 0;
        IF v_line IS NULL OR (NOT v_over AND NOT v_under) THEN RETURN 'push'; END IF;
        IF v_picked > v_line THEN
            RETURN CASE WHEN v_over THEN 'win' ELSE 'loss' END;
        END IF;
        IF v_picked < v_line THEN
            RETURN CASE WHEN v_under THEN 'win' ELSE 'loss' END;
        END IF;
        RETURN 'push';
    END IF;

    IF v_market = 'odd_even' THEN
        v_combined := p_home + p_away;
        v_odd := position('odd' IN v_side) > 0;
        IF NOT v_odd AND position('even' IN v_side) = 0 THEN RETURN 'push'; END IF;
        -- A remainder of exactly 1 is odd. "odd" wins over "even" if both appear.
        IF v_odd = (mod(abs(v_combined), 2) = 1) THEN RETURN 'win'; END IF;
        RETURN 'loss';
    END IF;

    -- Props, futures, and unknown markets are not score grades.
    RETURN NULL;
END;
$fn$;

DO $preflight$
DECLARE
    rec record;
    rowb record;
    computed text;
BEGIN
    FOR rec IN
        SELECT * FROM (VALUES
            ('30183d33-15a9-4a4e-aa5c-14a8a9763920'::uuid, 'loss'),
            ('e1a4ab3d-5cd1-4e6a-86a5-f2ce30a18174'::uuid, 'loss'),
            ('f5df721b-b950-495e-b71e-8c1a345f0946'::uuid, 'push'),
            ('62f2770d-c346-4dad-92d4-d1938cb26771'::uuid, 'win'),
            ('8cf80ab7-d960-4195-a8c5-cda9b2c13a4f'::uuid, 'win'),
            ('a3ac548c-dbec-4d24-aa8a-a86b18825877'::uuid, 'loss'),
            ('d6abc1ca-7649-4dbe-aa6b-38be19a0a391'::uuid, 'win'),
            ('2a03b6cc-32c9-4c8c-8a21-b6edf0eb1c0e'::uuid, 'loss'),
            ('d72ce413-fb81-4128-a3f0-5ded7a0e80fe'::uuid, 'win'),
            ('2a9b0724-65ab-4048-998c-9076bfe5972c'::uuid, 'win'),
            ('eca3a6ed-7227-44e2-a158-30eb2e241b08'::uuid, 'loss'),
            ('1513eae2-3cf0-4d72-aa4a-7be446280302'::uuid, 'loss'),
            ('e7b6b952-f01e-4ed5-9bdf-349291654c78'::uuid, 'loss'),
            ('494f61a2-785c-4671-a2c4-e314c033538e'::uuid, 'win'),
            ('4c373c6c-3151-426f-a947-8457e8e0ad29'::uuid, 'win'),
            ('04e56870-d4f5-479a-9d7b-f6eb5d0bf131'::uuid, 'push'),
            ('8878cfeb-cc50-4a62-928d-3d3fddcc5787'::uuid, 'win'),
            ('bfdfc97e-1562-4d1c-8920-5222266537c8'::uuid, 'win'),
            ('c436c5b5-83a1-4195-baba-3dfbbf81c586'::uuid, 'loss'),
            ('9ffb64bb-7c78-4229-a508-3fa28e34e998'::uuid, 'loss'),
            ('5305ab4f-1158-4873-b76b-10d39209a745'::uuid, 'loss'),
            ('7b27d69b-ab09-4681-992c-f3cf104dfd45'::uuid, 'loss'),
            ('fa31f84f-6ed8-4342-819b-ed9cda81c49b'::uuid, 'loss')
        ) AS t(id, expected)
    LOOP
        SELECT
            b.grade_result,
            b.is_parlay,
            b.status AS bet_status,
            b.market,
            b.side,
            e.status AS event_status,
            e.home_score,
            e.away_score,
            e.home_team,
            e.away_team
          INTO rowb
          FROM bets b
          LEFT JOIN events e ON lower(e.id::text) = lower(b.event_id)
         WHERE b.id = rec.id;

        IF NOT FOUND THEN
            CONTINUE;
        END IF;

        IF rowb.is_parlay IS NOT TRUE OR rowb.bet_status IS DISTINCT FROM 'settled' THEN
            RAISE EXCEPTION
                '071: leg % is not a settled parlay leg (is_parlay=%, status=%)',
                rec.id, rowb.is_parlay, rowb.bet_status;
        END IF;

        IF rowb.grade_result IS NOT NULL THEN
            IF rowb.grade_result IS DISTINCT FROM rec.expected THEN
                RAISE EXCEPTION
                    '071: leg % already has grade_result %, expected %',
                    rec.id, rowb.grade_result, rec.expected;
            END IF;
            CONTINUE;
        END IF;

        IF rowb.event_status IS DISTINCT FROM 'final'
           OR rowb.home_score IS NULL
           OR rowb.away_score IS NULL THEN
            RAISE EXCEPTION
                '071: leg % was expected to grade as % but its event is not final with scores',
                rec.id, rec.expected;
        END IF;

        computed := pg_temp.grade_score_leg(
            rowb.market,
            rowb.side,
            rowb.home_score::numeric,
            rowb.away_score::numeric,
            rowb.home_team,
            rowb.away_team
        );

        IF computed IS DISTINCT FROM rec.expected THEN
            RAISE EXCEPTION
                '071: leg % computes as %, expected % (market %, side %, score %-% )',
                rec.id, computed, rec.expected, rowb.market, rowb.side,
                rowb.away_score, rowb.home_score;
        END IF;
    END LOOP;
END;
$preflight$;

-- The result is computed in a SELECT, where the bet and the event can
-- both be named. An UPDATE ... FROM LATERAL cannot see the target row.
WITH graded AS (
    SELECT
        b.id,
        pg_temp.grade_score_leg(
            b.market,
            b.side,
            e.home_score::numeric,
            e.away_score::numeric,
            e.home_team,
            e.away_team
        ) AS result
      FROM bets b
      JOIN events e ON lower(e.id::text) = lower(b.event_id)
     WHERE b.is_parlay IS TRUE
       AND b.status = 'settled'
       AND b.grade_result IS NULL
       AND e.status = 'final'
       AND e.home_score IS NOT NULL
       AND e.away_score IS NOT NULL
)
UPDATE bets b
   SET grade_result = graded.result,
       updated_at = NOW()
  FROM graded
 WHERE b.id = graded.id
   AND graded.result IN ('win', 'loss', 'push');

DROP FUNCTION pg_temp.grade_score_leg(text, text, numeric, numeric, text, text);
