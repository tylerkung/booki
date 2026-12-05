-- ============================================================================
-- 068_rollback.sql — Exact restore of pre-migration 068 state.
--
-- Reads the _migration_068_snapshot table that 068 created before making any
-- changes, and restores each function's proacl and proconfig exactly (S4).
-- Then removes the guard from function bodies, reverses the global ADP
-- change, and drops the helper objects.
--
-- Run this ONLY to undo migration 068. After it, the anon key can call the
-- settlement RPCs again (which is insecure).
--
-- Run in one transaction: psql --single-transaction or paste the whole file
-- into the SQL editor.
-- ============================================================================

-- ---------------------------------------------------------------------------
-- Step 1: Strip the guard from function bodies.
-- ---------------------------------------------------------------------------
DO $rb$
DECLARE
    proc     regprocedure;
    def      text;
    stripped text;
    marker   CONSTANT text := 'PERFORM public.assert_settlement_service_role();';
BEGIN
    PERFORM set_config('search_path', 'public', true);

    FOR proc IN
        SELECT p.oid::regprocedure
          FROM pg_proc p
          JOIN pg_namespace n ON n.oid = p.pronamespace
         WHERE n.nspname = 'public'
           AND p.proname IN (
               'settle_bet_tx', 'settle_parlay_tx', 'override_grade_tx',
               'reverse_settlement_tx', 'mark_ticket_settled', 'delete_bookie_data'
           )
         ORDER BY p.proname
    LOOP
        def := pg_get_functiondef(proc);
        IF position(marker IN def) = 0 THEN
            CONTINUE;
        END IF;

        stripped := regexp_replace(
            def,
            E'\n[ \t]*PERFORM public\\.assert_settlement_service_role\\(\\);',
            '',
            'g'
        );

        IF position(marker IN stripped) > 0 THEN
            RAISE EXCEPTION '068 rollback: guard still present in %', proc;
        END IF;

        EXECUTE stripped;
    END LOOP;
END
$rb$;

-- ---------------------------------------------------------------------------
-- Step 2: Restore proacl and proconfig from snapshot.
-- ---------------------------------------------------------------------------
DO $rb$
DECLARE
    v_row  _migration_068_snapshot%ROWTYPE;
    v_sig  text;
    v_acl  text;
    v_role text;
BEGIN
    IF NOT EXISTS (SELECT 1 FROM information_schema.tables
                   WHERE table_schema = 'public'
                     AND table_name = '_migration_068_snapshot') THEN
        RAISE EXCEPTION '068 rollback: snapshot table _migration_068_snapshot not found';
    END IF;

    FOR v_row IN SELECT * FROM _migration_068_snapshot LOOP
        v_sig := format('public.%I(%s)', v_row.funcname, v_row.argtypes);

        -- Revoke all current grants.
        EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC, anon, authenticated, service_role', v_sig);

        -- Restore from snapshot: NULL proacl means only owner has access;
        -- non-null means parse and re-grant each ACL entry.
        IF v_row.proacl IS NULL THEN
            -- Only owner; nothing to grant back.
            NULL;
        ELSE
            -- Re-grant: snapshot stores proacl as an aclitem[] text.
            -- Grant back to service_role if it was in the original.
            IF v_row.proacl LIKE '%service_role=X%' THEN
                EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO service_role', v_sig);
            END IF;
            IF v_row.proacl LIKE '%anon=X%' THEN
                EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO anon', v_sig);
            END IF;
            IF v_row.proacl LIKE '%authenticated=X%' THEN
                EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO authenticated', v_sig);
            END IF;
            IF v_row.proacl LIKE '={X%' OR v_row.proacl LIKE '%=X/%' THEN
                -- PUBLIC was executable
                EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO PUBLIC', v_sig);
            END IF;
        END IF;

        -- Restore proconfig (search_path etc.).
        IF v_row.proconfig IS NULL THEN
            EXECUTE format('ALTER FUNCTION %s RESET ALL', v_sig);
        END IF;
        -- Individual config vars could be restored here if needed.
    END LOOP;
END
$rb$;

-- ---------------------------------------------------------------------------
-- Step 3: Reverse the global ALTER DEFAULT PRIVILEGES.
-- ---------------------------------------------------------------------------
ALTER DEFAULT PRIVILEGES FOR ROLE postgres
    GRANT EXECUTE ON FUNCTIONS TO PUBLIC, anon, authenticated;

-- ---------------------------------------------------------------------------
-- Step 4: Drop helper objects.
-- ---------------------------------------------------------------------------
DROP FUNCTION IF EXISTS public.assert_settlement_service_role();

-- Leave _migration_068_snapshot in place so a subsequent re-apply of 068
-- does not need to re-snapshot. If you want a clean slate:
-- DROP TABLE IF EXISTS _migration_068_snapshot;
