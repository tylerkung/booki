-- ============================================================================
-- Migration 072: correct three parlay leg results graded from stale finals
--
-- NOT APPLIED. Tyler applies this file manually after merge.
-- Do not run it from CI, from a deploy script, or as part of supabase db
-- push. Paste the whole file into the SQL editor in one session.
--
-- What it writes
-- --------------
-- bets.grade_result only, on three rows, and only when that column is still
-- the stale result named below. The existing BEFORE UPDATE trigger
-- update_bets_updated_at also stamps updated_at. The UPDATE statement sets
-- no other column.
--
-- It does not INSERT, UPDATE, or DELETE ledger_entries, settlement_events,
-- balances, events, or any other bet. Ticket status stays 'settled'. Each
-- ticket already lost on a different leg and has exactly one active
-- settlement; this file raises if that is not true, and it raises again if
-- any ledger, settlement_events, or event row changed. A re-run matches
-- zero rows because the guard includes the current grade_result.
--
-- The three corrections (Dec 16, 2026). ESPN event ids are notes, not
-- columns this file writes.
--
--   62f2770d-c346-4dad-92d4-d1938cb26771  ticket 1fe6fc5c-f803-4081-b4ae-76e116b159f9
--     Michigan Wolverines +2.5. DB 22-21 graded win. ESPN 401920537 is
--     Miami 97, Michigan 70. Correct result: loss.
--   04e56870-d4f5-479a-9d7b-f6eb5d0bf131  ticket 6db477dd-2a99-4dcd-b53e-e40ab056f8ec
--     Philadelphia Flyers ML. DB 1-1 graded push. ESPN 401892828 is
--     Flyers 2, Maple Leafs 3. Correct result: loss.
--     The Lakers leg on this same ticket, 8878cfeb-cc50-4a62-928d-3d3fddcc5787,
--     stays win. Its DB score is stale and the result is still right.
--   f5df721b-b950-495e-b71e-8c1a345f0946  ticket 19769e0d-b463-4cc6-8773-80745d8792a0
--     Pittsburgh Penguins ML. DB 1-1 graded push. ESPN 401892841 is
--     Penguins 3, Blues 2. Correct result: win.
--
-- Left untouched, including when those rows exist: c2aa18ec (Warriors
-- futures) and 29217e89 (UFC), matched as bet ids. fe822d04 and b578ac98
-- are ticket ids (their bets are e4df12ed and 297c5d53). This file
-- snapshots those tickets and the ledger and settlement rows linked to
-- their bets, and it checks that ledger_entries row count and max(seq)
-- do not change.
--
-- Read-only check after this file commits. Expect grade_result
-- loss / loss / win, status settled, active_settlements 1, and the same
-- settlement amounts as before the paste.
--
--   SELECT
--     b.id AS leg_id,
--     b.ticket_id,
--     b.side,
--     b.status,
--     b.grade_result,
--     e.away_team,
--     e.away_score,
--     e.home_team,
--     e.home_score,
--     (
--       SELECT COUNT(*) FILTER (WHERE le.type = 'settlement')
--            - COUNT(*) FILTER (WHERE le.type = 'reversal')
--       FROM ledger_entries le
--       JOIN bets tb ON tb.id = le.bet_id
--       WHERE tb.ticket_id = b.ticket_id
--         AND le.type IN ('settlement', 'reversal')
--     ) AS active_settlements,
--     (
--       SELECT jsonb_agg(jsonb_build_object(
--         'ledger_id', le.id,
--         'bet_id', le.bet_id,
--         'type', le.type,
--         'amount', le.amount,
--         'entry_hash', le.entry_hash
--       ) ORDER BY le.created_at, le.id)
--       FROM ledger_entries le
--       JOIN bets tb ON tb.id = le.bet_id
--       WHERE tb.ticket_id = b.ticket_id
--         AND le.type IN ('settlement', 'reversal')
--     ) AS settlement_rows
--   FROM bets b
--   LEFT JOIN events e ON lower(e.id::text) = lower(b.event_id)
--   WHERE b.id IN (
--     '62f2770d-c346-4dad-92d4-d1938cb26771',
--     '04e56870-d4f5-479a-9d7b-f6eb5d0bf131',
--     'f5df721b-b950-495e-b71e-8c1a345f0946'
--   )
--   ORDER BY b.id;
-- ============================================================================

BEGIN;

DO $fix$
DECLARE
    rec record;
    rowb record;
    v_active integer;
    v_other_loss integer;
    v_updated integer;
    v_bad integer;
    v_ledger_count bigint;
    v_ledger_max_seq bigint;
BEGIN
    CREATE TEMP TABLE _072_fix (
        leg_id uuid PRIMARY KEY,
        ticket_id uuid NOT NULL,
        from_result text NOT NULL,
        to_result text NOT NULL
    ) ON COMMIT DROP;

    INSERT INTO _072_fix (leg_id, ticket_id, from_result, to_result) VALUES
        ('62f2770d-c346-4dad-92d4-d1938cb26771', '1fe6fc5c-f803-4081-b4ae-76e116b159f9', 'win', 'loss'),
        ('04e56870-d4f5-479a-9d7b-f6eb5d0bf131', '6db477dd-2a99-4dcd-b53e-e40ab056f8ec', 'push', 'loss'),
        ('f5df721b-b950-495e-b71e-8c1a345f0946', '19769e0d-b463-4cc6-8773-80745d8792a0', 'push', 'win');

    -- Lock the legs and every other leg on those tickets before reading
    -- the settlement count. Protected bets are locked too so a concurrent
    -- writer cannot change them while this transaction holds them.
    PERFORM b.id
      FROM bets b
     WHERE b.id IN (SELECT leg_id FROM _072_fix)
        OR b.ticket_id IN (SELECT ticket_id FROM _072_fix)
        OR b.id::text ILIKE 'c2aa18ec%'
        OR b.id::text ILIKE '29217e89%'
        OR b.ticket_id::text ILIKE 'fe822d04%'
        OR b.ticket_id::text ILIKE 'b578ac98%'
        OR b.id::text ILIKE 'e4df12ed%'
        OR b.id::text ILIKE '297c5d53%'
     FOR UPDATE;

    CREATE TEMP TABLE _072_bet_before ON COMMIT DROP AS
    SELECT b.id,
           to_jsonb(b) AS full,
           (to_jsonb(b) - 'grade_result' - 'updated_at') AS rest
      FROM bets b
     WHERE b.ticket_id IN (SELECT ticket_id FROM _072_fix)
        OR b.id IN (SELECT leg_id FROM _072_fix)
        OR b.id::text ILIKE 'c2aa18ec%'
        OR b.id::text ILIKE '29217e89%'
        OR b.ticket_id::text ILIKE 'fe822d04%'
        OR b.ticket_id::text ILIKE 'b578ac98%'
        OR b.id::text ILIKE 'e4df12ed%'
        OR b.id::text ILIKE '297c5d53%';

    CREATE TEMP TABLE _072_ledger_before ON COMMIT DROP AS
    SELECT le.id, to_jsonb(le) AS full
      FROM ledger_entries le
     WHERE le.bet_id IN (
            SELECT b.id FROM bets b
             WHERE b.ticket_id IN (SELECT ticket_id FROM _072_fix)
                OR b.ticket_id::text ILIKE 'fe822d04%'
                OR b.ticket_id::text ILIKE 'b578ac98%'
                OR b.id::text ILIKE 'e4df12ed%'
                OR b.id::text ILIKE '297c5d53%'
           );

    CREATE TEMP TABLE _072_settlement_before ON COMMIT DROP AS
    SELECT se.id, to_jsonb(se) AS full
      FROM settlement_events se
     WHERE se.bet_id IN (
            SELECT b.id FROM bets b
             WHERE b.ticket_id IN (SELECT ticket_id FROM _072_fix)
                OR b.ticket_id::text ILIKE 'fe822d04%'
                OR b.ticket_id::text ILIKE 'b578ac98%'
                OR b.id::text ILIKE 'e4df12ed%'
                OR b.id::text ILIKE '297c5d53%'
           );

    CREATE TEMP TABLE _072_event_before ON COMMIT DROP AS
    SELECT e.id, to_jsonb(e) AS full
      FROM events e
     WHERE lower(e.id::text) IN (
            SELECT lower(b.event_id)
              FROM bets b
             WHERE b.id IN (SELECT leg_id FROM _072_fix)
           );

    SELECT count(*)::bigint, COALESCE(max(seq), 0)
      INTO v_ledger_count, v_ledger_max_seq
      FROM ledger_entries;

    FOR rec IN SELECT * FROM _072_fix LOOP
        SELECT b.grade_result, b.is_parlay, b.status, b.ticket_id
          INTO rowb
          FROM bets b
         WHERE b.id = rec.leg_id;

        IF NOT FOUND THEN
            RAISE NOTICE '072: leg % is not in this database; skipped', rec.leg_id;
            CONTINUE;
        END IF;

        IF rowb.is_parlay IS NOT TRUE
           OR rowb.status IS DISTINCT FROM 'settled'
           OR rowb.ticket_id IS DISTINCT FROM rec.ticket_id THEN
            RAISE EXCEPTION
                '072: leg % is not the settled parlay leg on ticket % (is_parlay=%, status=%, ticket=%)',
                rec.leg_id, rec.ticket_id, rowb.is_parlay, rowb.status, rowb.ticket_id;
        END IF;

        IF rowb.grade_result IS DISTINCT FROM rec.from_result
           AND rowb.grade_result IS DISTINCT FROM rec.to_result THEN
            RAISE EXCEPTION
                '072: leg % grade_result is %, expected % or already %',
                rec.leg_id, rowb.grade_result, rec.from_result, rec.to_result;
        END IF;

        SELECT (
            COUNT(*) FILTER (WHERE le.type = 'settlement')
            - COUNT(*) FILTER (WHERE le.type = 'reversal')
        )::integer
          INTO v_active
          FROM ledger_entries le
          JOIN bets tb ON tb.id = le.bet_id
         WHERE tb.ticket_id = rec.ticket_id
           AND le.type IN ('settlement', 'reversal');

        IF v_active IS DISTINCT FROM 1 THEN
            RAISE EXCEPTION
                '072: ticket % has % active settlements; expected 1. No grade_result was changed.',
                rec.ticket_id, v_active;
        END IF;

        SELECT count(*)::integer
          INTO v_other_loss
          FROM bets
         WHERE ticket_id = rec.ticket_id
           AND id <> rec.leg_id
           AND grade_result = 'loss';

        IF v_other_loss < 1 THEN
            RAISE EXCEPTION
                '072: ticket % has no other losing leg; refusing to edit %',
                rec.ticket_id, rec.leg_id;
        END IF;

        IF rowb.grade_result = rec.from_result THEN
            UPDATE bets
               SET grade_result = rec.to_result
             WHERE id = rec.leg_id
               AND grade_result = rec.from_result
               AND is_parlay IS TRUE
               AND status = 'settled'
               AND ticket_id = rec.ticket_id;
            GET DIAGNOSTICS v_updated = ROW_COUNT;
            IF v_updated IS DISTINCT FROM 1 THEN
                RAISE EXCEPTION '072: leg % update changed % rows', rec.leg_id, v_updated;
            END IF;
        END IF;
    END LOOP;

    SELECT count(*)::integer
      INTO v_bad
      FROM bets b
      JOIN _072_bet_before s ON s.id = b.id
     WHERE b.id NOT IN (SELECT leg_id FROM _072_fix)
       AND to_jsonb(b) IS DISTINCT FROM s.full;

    IF v_bad <> 0 THEN
        RAISE EXCEPTION '072: a bet other than the three legs changed';
    END IF;

    SELECT count(*)::integer
      INTO v_bad
      FROM bets b
      JOIN _072_fix f ON f.leg_id = b.id
      JOIN _072_bet_before s ON s.id = b.id
     WHERE b.status IS DISTINCT FROM 'settled'
        OR b.grade_result IS DISTINCT FROM f.to_result
        OR (to_jsonb(b) - 'grade_result' - 'updated_at') IS DISTINCT FROM s.rest;

    IF v_bad <> 0 THEN
        RAISE EXCEPTION '072: a corrected leg changed something other than grade_result';
    END IF;

    SELECT count(*)::integer
      INTO v_bad
      FROM _072_ledger_before s
      LEFT JOIN ledger_entries le ON le.id = s.id
     WHERE le.id IS NULL
        OR to_jsonb(le) IS DISTINCT FROM s.full;

    IF v_bad <> 0 THEN
        RAISE EXCEPTION '072: a ledger row changed or disappeared';
    END IF;

    SELECT count(*)::integer
      INTO v_bad
      FROM ledger_entries le
     WHERE le.bet_id IN (
            SELECT b.id FROM bets b
             WHERE b.ticket_id IN (SELECT ticket_id FROM _072_fix)
                OR b.ticket_id::text ILIKE 'fe822d04%'
                OR b.ticket_id::text ILIKE 'b578ac98%'
                OR b.id::text ILIKE 'e4df12ed%'
                OR b.id::text ILIKE '297c5d53%'
           )
       AND NOT EXISTS (SELECT 1 FROM _072_ledger_before s WHERE s.id = le.id);

    IF v_bad <> 0 THEN
        RAISE EXCEPTION '072: a ledger row was inserted';
    END IF;

    SELECT count(*)::integer
      INTO v_bad
      FROM _072_settlement_before s
      LEFT JOIN settlement_events se ON se.id = s.id
     WHERE se.id IS NULL
        OR to_jsonb(se) IS DISTINCT FROM s.full;

    IF v_bad <> 0 THEN
        RAISE EXCEPTION '072: a settlement_events row changed or disappeared';
    END IF;

    SELECT count(*)::integer
      INTO v_bad
      FROM settlement_events se
     WHERE se.bet_id IN (
            SELECT b.id FROM bets b
             WHERE b.ticket_id IN (SELECT ticket_id FROM _072_fix)
                OR b.ticket_id::text ILIKE 'fe822d04%'
                OR b.ticket_id::text ILIKE 'b578ac98%'
                OR b.id::text ILIKE 'e4df12ed%'
                OR b.id::text ILIKE '297c5d53%'
           )
       AND NOT EXISTS (SELECT 1 FROM _072_settlement_before s WHERE s.id = se.id);

    IF v_bad <> 0 THEN
        RAISE EXCEPTION '072: a settlement_events row was inserted';
    END IF;

    SELECT count(*)::integer
      INTO v_bad
      FROM _072_event_before s
      LEFT JOIN events e ON e.id = s.id
     WHERE e.id IS NULL
        OR to_jsonb(e) IS DISTINCT FROM s.full;

    IF v_bad <> 0 THEN
        RAISE EXCEPTION '072: an event row changed or disappeared';
    END IF;

    IF (SELECT count(*)::bigint FROM ledger_entries) IS DISTINCT FROM v_ledger_count
       OR (SELECT COALESCE(max(seq), 0) FROM ledger_entries) IS DISTINCT FROM v_ledger_max_seq THEN
        RAISE EXCEPTION '072: ledger row count or max seq changed';
    END IF;
END;
$fix$;

COMMIT;
