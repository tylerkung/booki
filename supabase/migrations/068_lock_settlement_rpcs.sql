-- ============================================================================
-- 068 — Lock all internal RPCs to service_role
--
-- Context
-- -------
-- Supabase's default privileges grant EXECUTE to anon and authenticated for
-- every function created in public, by name. A REVOKE FROM PUBLIC does not
-- remove those named grants; it only strips the PUBLIC pseudo-role. Anyone
-- holding the anon key could call settle_bet_tx, settle_parlay_tx,
-- override_grade_tx, reverse_settlement_tx, mark_ticket_settled,
-- delete_bookie_data, and others through PostgREST and settle, override,
-- reverse, or delete any bet.
--
-- What this file does
-- -------------------
-- 1. ALTER DEFAULT PRIVILEGES FOR ROLE postgres REVOKE EXECUTE ON FUNCTIONS
--    FROM PUBLIC, anon, authenticated — both the global form and
--    IN SCHEMA public. The global form alone does not stick on prod: a
--    schema-level default (postgres / public / functions = anon,
--    authenticated, service_role) is added on top, so a new public function
--    was still executable by anon. supabase_admin is not touched (postgres
--    is not a member; changing its default privileges would fail on prod).
--
-- 2. Every new function in public created after 068 is applied needs an
--    explicit GRANT EXECUTE if it is a client RPC or RLS helper. Forgetting
--    the grant fails closed: the client gets 401 for an RPC and
--    "permission denied for function" for an RLS helper used in a policy.
--    Add these lines to any new migration that creates a client function:
--      GRANT EXECUTE ON FUNCTION <name>(<args>) TO anon;         -- if public
--      GRANT EXECUTE ON FUNCTION <name>(<args>) TO authenticated; -- if logged in
--
-- 3. For each of the 21 internal functions:
--      REVOKE EXECUTE FROM PUBLIC, anon, authenticated
--      GRANT  EXECUTE TO service_role
--      ALTER FUNCTION SET search_path = public, pg_temp
--    Guard injection (service_role check) is added to the 7 write-path RPCs.
--
-- 4. The 6 client-callable functions (STAY list) get SET search_path only;
--    their anon/authenticated grants are preserved.
--
-- 5. A snapshot of pre-migration ACLs is written to
--    booki_internal._migration_068_snapshot so the rollback can restore
--    them exactly. The table is not in public: PostgREST exposes public,
--    and the default table ACL would let the anon key rewrite proacl.
--    booki_internal is not an exposed schema. RLS is on, and PUBLIC, anon,
--    and authenticated have no privileges on the schema or the table.
--
-- Migration ordering
-- ------------------
-- Apply AFTER 066 and 067. 068's global ADP ensures that 067's new functions
-- (settle_outright_tx etc.) and 066's ingest functions also land with the
-- restricted defaults. If 068 is applied first (before 067/066), the new
-- functions in 067 get the restricted default and their own REVOKE/GRANT
-- loops still work correctly — both orders are safe, but after-is safer.
-- 067 does not replace any of the five settlement functions, and 066 adds
-- only a column. Neither requires 068 to be re-run.
--
-- Data-fix migrations that use a cli_login_postgres session (supabase CLI)
-- will fail the guard if they set a user JWT (see N1 from the PR review).
-- Those migrations must use createServiceClient or run as postgres with no
-- JWT header.
--
-- Running this file
-- -----------------
-- Apply in one transaction: psql --single-transaction or paste the whole
-- file into the SQL editor. A partial apply leaves the assert function and
-- snapshot table created but no grants changed, which is safe to re-run.
-- Re-running is a no-op (snapshot skipped, guard already present, grants
-- already set).
-- ============================================================================

-- ---------------------------------------------------------------------------
-- Prerequisites: roles and the 8 functions that must exist
-- ---------------------------------------------------------------------------
DO $pre$
DECLARE
    missing text;
BEGIN
    FOREACH missing IN ARRAY ARRAY['anon', 'authenticated', 'service_role'] LOOP
        IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = missing) THEN
            RAISE EXCEPTION '068 requires role %', missing;
        END IF;
    END LOOP;

    FOREACH missing IN ARRAY ARRAY[
        'public.settle_bet_tx(uuid,uuid,text,text)',
        'public.settle_parlay_tx(uuid,uuid,text,text,numeric,text,jsonb)',
        'public.override_grade_tx(uuid,uuid,text,text,text)',
        'public.reverse_settlement_tx(uuid,uuid,text,text)',
        'public.mark_ticket_settled(uuid,timestamptz)',
        'public.settlement_ticket_lock(uuid)',
        'public.active_settlement_count(uuid)',
        'public.reject_duplicate_active_settlement()',
        'public.delete_bookie_data(uuid)'
    ] LOOP
        IF to_regprocedure(missing) IS NULL THEN
            RAISE EXCEPTION
                '068 requires %. Apply migrations 015–063 and 025 first.',
                missing;
        END IF;
    END LOOP;
END
$pre$;

-- ---------------------------------------------------------------------------
-- Snapshot table: captures current proacl + proconfig for every target
-- function so the rollback can restore them exactly (S4). The INSERT is
-- skipped on a re-run (snapshot already exists).
--
-- Not in public. A public table with no RLS inherits
-- anon=arwdDxtm, authenticated=arwdDxtm, and the rollback grants from the
-- stored proacl text. booki_internal is not in the exposed API schemas.
-- RLS with no policy denies every non-owner; the REVOKEs deny the grants
-- even if a later config exposes the schema.
-- ---------------------------------------------------------------------------
CREATE SCHEMA IF NOT EXISTS booki_internal;

REVOKE ALL ON SCHEMA booki_internal FROM PUBLIC, anon, authenticated;
GRANT USAGE ON SCHEMA booki_internal TO postgres, service_role;

CREATE TABLE IF NOT EXISTS booki_internal._migration_068_snapshot (
    funcoid       OID      PRIMARY KEY,
    funcname      TEXT     NOT NULL,
    argtypes      TEXT     NOT NULL,
    proacl        TEXT,
    proconfig     TEXT[]
);

-- A draft of this migration created the table in public. Move those rows
-- once, then drop the exposed copy. Prod has not applied 068, so this is
-- a no-op there.
DO $move$
BEGIN
    IF to_regclass('public._migration_068_snapshot') IS NOT NULL THEN
        INSERT INTO booki_internal._migration_068_snapshot
            (funcoid, funcname, argtypes, proacl, proconfig)
        SELECT funcoid, funcname, argtypes, proacl, proconfig
          FROM public._migration_068_snapshot
        ON CONFLICT (funcoid) DO NOTHING;
        DROP TABLE public._migration_068_snapshot;
    END IF;
END
$move$;

ALTER TABLE booki_internal._migration_068_snapshot ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON TABLE booki_internal._migration_068_snapshot
    FROM PUBLIC, anon, authenticated;
GRANT ALL ON TABLE booki_internal._migration_068_snapshot
    TO postgres, service_role;

INSERT INTO booki_internal._migration_068_snapshot (funcoid, funcname, argtypes, proacl, proconfig)
SELECT
    p.oid,
    p.proname,
    pg_get_function_identity_arguments(p.oid),
    p.proacl::text,
    p.proconfig
FROM pg_proc p
JOIN pg_namespace n ON n.oid = p.pronamespace
WHERE n.nspname = 'public'
  AND p.proname IN (
      'settle_bet_tx', 'settle_parlay_tx', 'override_grade_tx',
      'reverse_settlement_tx', 'mark_ticket_settled',
      'settlement_ticket_lock', 'active_settlement_count',
      'reject_duplicate_active_settlement', 'delete_bookie_data',
      'call_auto_refresh_games', 'call_grade_player_props',
      'call_refresh_live_scores', 'call_send_followup_email',
      'call_sync_games', 'call_sync_player_props',
      'call_sync_player_props_mlb', 'get_dormant_organizers',
      'get_player_balance', 'validate_ledger_chain',
      'superseded_market_ids', 'enforce_player_self_update_columns',
      'get_event_player_props', 'get_invite', 'get_player_bookie_id',
      'get_player_id', 'get_user_bookie_id', 'is_bookie'
  )
ON CONFLICT (funcoid) DO NOTHING;

-- ---------------------------------------------------------------------------
-- Global default privileges: strip PUBLIC, anon, authenticated from every
-- future function created by postgres in any schema.
--
-- Both forms. The global revoke covers schemas that have no default of
-- their own. Prod also has a schema-level default on public that grants
-- anon and authenticated, and that one is applied in addition to the
-- global default — so the global revoke alone leaves new public functions
-- executable by anon. supabase_admin is NOT listed here: postgres is not a
-- member of that role and would get permission denied.
-- ---------------------------------------------------------------------------
ALTER DEFAULT PRIVILEGES FOR ROLE postgres
    REVOKE EXECUTE ON FUNCTIONS FROM PUBLIC, anon, authenticated;

ALTER DEFAULT PRIVILEGES FOR ROLE postgres IN SCHEMA public
    REVOKE EXECUTE ON FUNCTIONS FROM PUBLIC, anon, authenticated;

-- ---------------------------------------------------------------------------
-- Defense-in-depth guard: assert the caller is service_role.
--
-- PostgREST sets request.jwt.claims (JSON object) in PostgREST ≥ 10 and
-- request.jwt.claim.role (scalar) in legacy versions. We read the JSON
-- object first (N2: prefer the canonical key).
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.assert_settlement_service_role()
RETURNS void
LANGUAGE plpgsql
SET search_path = public
AS $fn$
DECLARE
    v_role   text;
    v_claims text;
BEGIN
    -- Read the canonical PostgREST ≥10 claims object first (N2).
    v_claims := nullif(current_setting('request.jwt.claims', true), '');
    IF v_claims IS NOT NULL THEN
        BEGIN
            v_role := v_claims::json->>'role';
        EXCEPTION
            WHEN invalid_text_representation THEN v_role := NULL;
        END;
    END IF;

    -- Fall back to the legacy scalar GUC.
    IF v_role IS NULL THEN
        v_role := nullif(current_setting('request.jwt.claim.role', true), '');
    END IF;

    -- Direct SQL sessions (pg_cron as postgres, SQL editor, data migrations).
    IF session_user IN ('postgres', 'supabase_admin') THEN
        RETURN;
    END IF;

    -- PostgREST service-role path: authenticator switches to service_role.
    IF session_user = 'authenticator' AND v_role = 'service_role' THEN
        RETURN;
    END IF;

    RAISE EXCEPTION 'settlement RPC requires service_role'
        USING ERRCODE = '42501';
END;
$fn$;

-- assert_settlement_service_role is called only from SECURITY DEFINER RPCs;
-- it must not be callable by any external role.
REVOKE ALL ON FUNCTION public.assert_settlement_service_role()
    FROM PUBLIC, anon, authenticated, service_role;

-- Grant to the function owners so the SECURITY DEFINER bodies can call it.
DO $grd$
DECLARE
    v_owner text;
BEGIN
    FOR v_owner IN
        SELECT DISTINCT pg_get_userbyid(p.proowner)
          FROM pg_proc p
          JOIN pg_namespace n ON n.oid = p.pronamespace
         WHERE n.nspname = 'public'
           AND p.proname IN (
               'settle_bet_tx', 'settle_parlay_tx', 'override_grade_tx',
               'reverse_settlement_tx', 'mark_ticket_settled',
               'delete_bookie_data'
           )
    LOOP
        EXECUTE format(
            'GRANT EXECUTE ON FUNCTION public.assert_settlement_service_role() TO %I',
            v_owner
        );
    END LOOP;
END
$grd$;

-- ---------------------------------------------------------------------------
-- Inject the guard into the 7 write-path RPCs.
--
-- pg_get_functiondef returns the live body — including any drift from the
-- repo. We split on the dollar-quote delimiter so the regex only searches
-- the function body, not the header or leading block comments (N3).
--
-- A re-run sees the marker and skips.
-- ---------------------------------------------------------------------------
DO $inj$
DECLARE
    proc         regprocedure;
    def          text;
    v_delim      text;
    v_header     text;
    v_body       text;
    v_body_new   text;
    injected     text;
    marker CONSTANT text := 'PERFORM public.assert_settlement_service_role();';
BEGIN
    PERFORM set_config('search_path', 'public', true);

    FOR proc IN
        SELECT p.oid::regprocedure
          FROM pg_proc p
          JOIN pg_namespace n ON n.oid = p.pronamespace
         WHERE n.nspname = 'public'
           AND p.proname IN (
               'settle_bet_tx', 'settle_parlay_tx', 'override_grade_tx',
               'reverse_settlement_tx', 'mark_ticket_settled',
               'delete_bookie_data'
           )
         ORDER BY p.proname
    LOOP
        def := pg_get_functiondef(proc);

        IF position(marker IN def) > 0 THEN
            CONTINUE;  -- already guarded (re-run or prior apply)
        END IF;

        -- Extract the dollar-quote delimiter that wraps the function body.
        -- pg_get_functiondef always uses a consistent $fn$ or $function$ etc.
        v_delim := (regexp_matches(def, 'AS (\$[^\$]*\$)', 'i'))[1];
        IF v_delim IS NULL THEN
            RAISE EXCEPTION '068: cannot find dollar-quote delimiter in %', proc;
        END IF;

        -- Split: header (up to and including opening delimiter) + body + closing.
        v_header := split_part(def, v_delim, 1) || v_delim;
        v_body   := split_part(def, v_delim, 2);

        -- Inject on the first standalone BEGIN line inside the body.
        v_body_new := regexp_replace(
            v_body,
            '^([ \t]*)BEGIN[ \t]*$',
            E'\\1BEGIN\n\\1    ' || marker,
            'n'
        );

        IF v_body_new = v_body OR position(marker IN v_body_new) = 0 THEN
            RAISE EXCEPTION '068: could not inject guard into %', proc;
        END IF;

        IF (length(v_body_new) - length(replace(v_body_new, marker, '')))
           / length(marker) <> 1 THEN
            RAISE EXCEPTION '068: guard would appear more than once in %', proc;
        END IF;

        injected := v_header || v_body_new || v_delim;
        EXECUTE injected;
        EXECUTE format('ALTER FUNCTION %s SET search_path = public, pg_temp', proc);
    END LOOP;
END
$inj$;

-- ---------------------------------------------------------------------------
-- Revoke/grant/search_path for all 21 internal functions.
--
-- Functions are processed regardless of language. SQL functions cannot have
-- the guard injected, but their ACL is still revoked. Trigger functions
-- (reject_duplicate_active_settlement, enforce_player_self_update_columns)
-- cannot be called directly by external callers — the trigger framework
-- invokes them — but we revoke PUBLIC anyway to remove them from the API
-- surface. Cron wrappers (call_*) are called by pg_cron as postgres, which
-- bypasses the guard; they just need anon/authenticated revoked.
--
-- call_refresh_live_scores is added out-of-band on prod; this loop skips it
-- gracefully if the function does not exist in this database.
-- ---------------------------------------------------------------------------
DO $rev$
DECLARE
    v_fn   text;
    v_oid  OID;
    v_fns  text[] := ARRAY[
        'settle_bet_tx',
        'settle_parlay_tx',
        'override_grade_tx',
        'reverse_settlement_tx',
        'mark_ticket_settled',
        'settlement_ticket_lock',
        'active_settlement_count',
        'reject_duplicate_active_settlement',
        'delete_bookie_data',
        'call_auto_refresh_games',
        'call_grade_player_props',
        'call_refresh_live_scores',
        'call_send_followup_email',
        'call_sync_games',
        'call_sync_player_props',
        'call_sync_player_props_mlb',
        'get_dormant_organizers',
        'get_player_balance',
        'validate_ledger_chain',
        'superseded_market_ids',
        'enforce_player_self_update_columns'
    ];
    v_sig  text;
BEGIN
    FOR v_fn IN SELECT unnest(v_fns) LOOP
        FOR v_oid IN
            SELECT p.oid
              FROM pg_proc p
              JOIN pg_namespace n ON n.oid = p.pronamespace
             WHERE n.nspname = 'public' AND p.proname = v_fn
        LOOP
            v_sig := v_oid::regprocedure::text;

            EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC', v_sig);
            EXECUTE format('REVOKE ALL ON FUNCTION %s FROM anon', v_sig);
            EXECUTE format('REVOKE ALL ON FUNCTION %s FROM authenticated', v_sig);
            EXECUTE format('GRANT  EXECUTE ON FUNCTION %s TO service_role', v_sig);

            -- Cron wrappers need postgres too (pg_cron runs as postgres).
            IF v_fn LIKE 'call_%' THEN
                EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO postgres', v_sig);
            END IF;

            -- Set search_path if not already set (idempotent via ALTER FUNCTION).
            EXECUTE format(
                'ALTER FUNCTION %s SET search_path = public, pg_temp',
                v_sig
            );
        END LOOP;
    END LOOP;
END
$rev$;

-- ---------------------------------------------------------------------------
-- STAY functions: add SET search_path only. Their anon/authenticated EXECUTE
-- grants are preserved. These are the client-callable RPCs and RLS helpers.
-- ---------------------------------------------------------------------------
DO $stay$
DECLARE
    v_fn   text;
    v_oid  OID;
    v_sig  text;
    v_fns  text[] := ARRAY[
        'get_event_player_props',
        'get_invite',
        'get_player_bookie_id',
        'get_player_id',
        'get_user_bookie_id',
        'is_bookie'
    ];
BEGIN
    FOR v_fn IN SELECT unnest(v_fns) LOOP
        FOR v_oid IN
            SELECT p.oid
              FROM pg_proc p
              JOIN pg_namespace n ON n.oid = p.pronamespace
             WHERE n.nspname = 'public' AND p.proname = v_fn
        LOOP
            v_sig := v_oid::regprocedure::text;
            EXECUTE format(
                'ALTER FUNCTION %s SET search_path = public, pg_temp',
                v_sig
            );
        END LOOP;
    END LOOP;
END
$stay$;

-- ---------------------------------------------------------------------------
-- Verify: every listed function must be locked down. RAISE on any failure
-- so the SQL editor surfaces the problem rather than leaving a partial state.
-- (S3)
-- ---------------------------------------------------------------------------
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
    v_sig   text;
    v_def   text;
    v_needs_guard text[] := ARRAY[
        'settle_bet_tx', 'settle_parlay_tx', 'override_grade_tx',
        'reverse_settlement_tx', 'mark_ticket_settled', 'delete_bookie_data'
    ];
BEGIN
    -- Check ACLs on the main ten (critical functions).
    FOR v_fn IN SELECT unnest(v_fns) LOOP
        FOR v_oid IN
            SELECT p.oid
              FROM pg_proc p
              JOIN pg_namespace n ON n.oid = p.pronamespace
             WHERE n.nspname = 'public' AND p.proname = v_fn
        LOOP
            v_sig := v_oid::regprocedure::text;

            IF has_function_privilege('anon', v_oid, 'EXECUTE') THEN
                RAISE EXCEPTION '068 verify: anon can still execute %', v_sig;
            END IF;
            IF has_function_privilege('authenticated', v_oid, 'EXECUTE') THEN
                RAISE EXCEPTION '068 verify: authenticated can still execute %', v_sig;
            END IF;
            IF NOT has_function_privilege('service_role', v_oid, 'EXECUTE') THEN
                RAISE EXCEPTION '068 verify: service_role cannot execute %', v_sig;
            END IF;

            -- Guard check on the write-path RPCs.
            IF v_fn = ANY(v_needs_guard) THEN
                v_def := pg_get_functiondef(v_oid);
                IF position('PERFORM public.assert_settlement_service_role();' IN v_def) = 0 THEN
                    RAISE EXCEPTION '068 verify: guard missing from %', v_sig;
                END IF;
            END IF;
        END LOOP;
    END LOOP;

    -- STAY functions must still be callable by authenticated.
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
                RAISE EXCEPTION '068 verify: authenticated lost access to STAY function %',
                    v_oid::regprocedure;
            END IF;
        END LOOP;
    END LOOP;

    RAISE NOTICE '068 verify: all checks passed';
END
$verify$;
