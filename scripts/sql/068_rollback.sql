-- ============================================================================
-- 068_rollback.sql — Restore the ACLs 068 snapshotted, and nothing broader.
--
-- On prod the snapshot is the Dec 4 stopgap: 21 internal functions locked to
-- service_role, 6 client functions (get_invite and the other STAY names)
-- still open to anon and authenticated. This script puts those ACLs back.
-- It does not grant PUBLIC. The previous matcher treated every
-- `postgres=X/postgres` entry as PUBLIC, which would have reopened
-- delete_bookie_data and the settlement RPCs.
--
-- It also does not grant default privileges back to anon or authenticated.
-- 068's revoke on future functions stays in place. A new function created
-- after this rollback is closed until a migration grants it on purpose.
--
-- search_path (and any other proconfig) is restored from the snapshot.
-- A null proconfig is RESET ALL, which is what the function had before 068
-- set search_path.
--
-- Run this ONLY to undo migration 068. Run it in one transaction.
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
    v_row     booki_internal._migration_068_snapshot%ROWTYPE;
    v_sig     text;
    v_body    text;
    v_entry   text;
    v_grantee text;
    v_privs   text;
    v_cfg     text;
BEGIN
    IF to_regclass('booki_internal._migration_068_snapshot') IS NULL THEN
        RAISE EXCEPTION '068 rollback: snapshot table booki_internal._migration_068_snapshot not found';
    END IF;

    FOR v_row IN SELECT * FROM booki_internal._migration_068_snapshot LOOP
        v_sig := format('public.%I(%s)', v_row.funcname, v_row.argtypes);

        -- Drop whatever 068 granted, then put the snapshot's named grants
        -- back. PUBLIC is never re-granted: an empty grantee (`=X/...`) is
        -- the PUBLIC entry, and `postgres=X/postgres` must not be read as one.
        EXECUTE format(
            'REVOKE ALL ON FUNCTION %s FROM PUBLIC, anon, authenticated, service_role',
            v_sig
        );

        v_body := btrim(COALESCE(v_row.proacl, ''), '{}');
        IF v_body <> '' THEN
            FOREACH v_entry IN ARRAY string_to_array(v_body, ',') LOOP
                v_grantee := split_part(v_entry, '=', 1);
                v_privs := split_part(split_part(v_entry, '=', 2), '/', 1);
                IF position('X' IN v_privs) = 0 THEN
                    CONTINUE;
                END IF;
                IF v_grantee = '' THEN
                    RAISE NOTICE
                        '068 rollback: leaving PUBLIC without EXECUTE on %',
                        v_sig;
                    CONTINUE;
                END IF;
                EXECUTE format(
                    'GRANT EXECUTE ON FUNCTION %s TO %I',
                    v_sig, v_grantee
                );
            END LOOP;
        END IF;

        -- proconfig is text[] of name=value. search_path's value contains a
        -- comma (`public, pg_temp`); it is one element, not two.
        EXECUTE format('ALTER FUNCTION %s RESET ALL', v_sig);
        IF v_row.proconfig IS NOT NULL THEN
            FOREACH v_cfg IN ARRAY v_row.proconfig LOOP
                IF position('=' IN v_cfg) = 0 THEN
                    RAISE EXCEPTION
                        '068 rollback: proconfig % on % has no value',
                        v_cfg, v_sig;
                END IF;
                EXECUTE format('ALTER FUNCTION %s SET %s', v_sig, v_cfg);
            END LOOP;
        END IF;
    END LOOP;
END
$rb$;

-- ---------------------------------------------------------------------------
-- Step 3: Leave the default-privilege revoke in place.
--
-- The previous rollback ran
--   ALTER DEFAULT PRIVILEGES FOR ROLE postgres
--       GRANT EXECUTE ON FUNCTIONS TO PUBLIC, anon, authenticated;
-- which this database never had at the global level. That reopened every
-- function created afterwards. 068's revoke stays. Client RPCs still get
-- an explicit GRANT in their own migration.
-- ---------------------------------------------------------------------------

-- ---------------------------------------------------------------------------
-- Step 4: Drop helper objects.
-- ---------------------------------------------------------------------------
DROP FUNCTION IF EXISTS public.assert_settlement_service_role();

-- Leave booki_internal._migration_068_snapshot in place so a subsequent
-- re-apply of 068 does not need to re-snapshot. If you want a clean slate:
-- DROP TABLE IF EXISTS booki_internal._migration_068_snapshot;
