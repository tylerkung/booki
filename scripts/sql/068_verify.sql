-- ============================================================================
-- 068_verify.sql — Read-only check that migration 068 is correctly applied.
--
-- Every RAISE EXCEPTION indicates a problem. No RAISEs + final NOTICE means
-- all checks passed. Run this in the SQL editor after applying 068.
--
-- Does not call the functions. Does not write anything.
-- ============================================================================

DO $verify$
DECLARE
    v_bad   text;
    v_fns   text[] := ARRAY[
        'settle_bet_tx',
        'settle_parlay_tx',
        'override_grade_tx',
        'reverse_settlement_tx',
        'mark_ticket_settled',
        'settlement_ticket_lock',
        'active_settlement_count',
        'delete_bookie_data',
        'get_player_balance',
        'validate_ledger_chain'
    ];
    v_fn    text;
    v_oid   OID;
    v_def   text;
    v_needs_guard text[] := ARRAY[
        'settle_bet_tx', 'settle_parlay_tx', 'override_grade_tx',
        'reverse_settlement_tx', 'mark_ticket_settled', 'delete_bookie_data'
    ];
BEGIN
    FOR v_fn IN SELECT unnest(v_fns) LOOP
        FOR v_oid IN
            SELECT p.oid
              FROM pg_proc p
              JOIN pg_namespace n ON n.oid = p.pronamespace
             WHERE n.nspname = 'public' AND p.proname = v_fn
        LOOP
            IF has_function_privilege('anon', v_oid, 'EXECUTE') THEN
                RAISE EXCEPTION 'FAIL: anon can execute %', v_oid::regprocedure;
            END IF;
            IF has_function_privilege('authenticated', v_oid, 'EXECUTE') THEN
                RAISE EXCEPTION 'FAIL: authenticated can execute %', v_oid::regprocedure;
            END IF;
            IF NOT has_function_privilege('service_role', v_oid, 'EXECUTE') THEN
                RAISE EXCEPTION 'FAIL: service_role cannot execute %', v_oid::regprocedure;
            END IF;

            IF v_fn = ANY(v_needs_guard) THEN
                v_def := pg_get_functiondef(v_oid);
                IF position('PERFORM public.assert_settlement_service_role();' IN v_def) = 0 THEN
                    RAISE EXCEPTION 'FAIL: guard missing from %', v_oid::regprocedure;
                END IF;
            END IF;
        END LOOP;
    END LOOP;

    -- STAY functions: authenticated must still have access.
    FOREACH v_fn IN ARRAY ARRAY[
        'get_event_player_props', 'get_invite',
        'get_player_bookie_id', 'get_player_id',
        'get_user_bookie_id', 'is_bookie'
    ] LOOP
        FOR v_oid IN
            SELECT p.oid
              FROM pg_proc p
              JOIN pg_namespace n ON n.oid = p.pronamespace
             WHERE n.nspname = 'public' AND p.proname = v_fn
        LOOP
            IF NOT has_function_privilege('authenticated', v_oid, 'EXECUTE') THEN
                RAISE EXCEPTION 'FAIL: authenticated lost STAY function %',
                    v_oid::regprocedure;
            END IF;
        END LOOP;
    END LOOP;

    -- Snapshot table must exist.
    IF NOT EXISTS (SELECT 1 FROM information_schema.tables
                   WHERE table_schema = 'public'
                     AND table_name = '_migration_068_snapshot') THEN
        RAISE EXCEPTION 'FAIL: _migration_068_snapshot table missing';
    END IF;

    RAISE NOTICE '068_verify: all checks passed — settlement RPCs are locked to service_role';
END
$verify$;

-- Summary table for eyeball review.
SELECT
    p.proname                                           AS function,
    pg_get_function_identity_arguments(p.oid)           AS args,
    has_function_privilege('anon',          p.oid, 'EXECUTE') AS anon_exec,
    has_function_privilege('authenticated', p.oid, 'EXECUTE') AS auth_exec,
    has_function_privilege('service_role',  p.oid, 'EXECUTE') AS svc_exec,
    position(
        'PERFORM public.assert_settlement_service_role();'
        IN pg_get_functiondef(p.oid)
    ) > 0                                               AS guarded
FROM pg_proc p
JOIN pg_namespace n ON n.oid = p.pronamespace
WHERE n.nspname = 'public'
  AND p.proname IN (
      'settle_bet_tx', 'settle_parlay_tx', 'override_grade_tx',
      'reverse_settlement_tx', 'mark_ticket_settled',
      'settlement_ticket_lock', 'active_settlement_count',
      'delete_bookie_data', 'get_player_balance', 'validate_ledger_chain',
      'get_event_player_props', 'get_invite', 'get_player_bookie_id',
      'get_player_id', 'get_user_bookie_id', 'is_bookie'
  )
ORDER BY p.proname, args;
