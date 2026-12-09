#!/usr/bin/env bash
# Prove supabase/migrations/068_lock_settlement_rpcs.sql on a throwaway
# local Postgres 17 database.
#
# The fixture starts from a prod-like default-privileges environment where
# EXECUTE is granted to anon, authenticated, and service_role by name on
# every new function. Migration 063 provides the five real settlement
# bodies. 025 provides delete_bookie_data.
#
# Verifies:
#   - anon and authenticated are denied all 21 internal functions
#   - service_role is granted the 21 internal functions
#   - guard rejects even a leaked anon grant on settle_bet_tx, etc.
#   - the 6 STAY functions (get_invite et al.) remain callable
#   - new postgres functions are closed to anon after 068
#   - rollback restores and re-apply works
#   - 068_verify raises on a regression
#
# Requires PostgreSQL 17 installed and accepting local peer connections.
# Does NOT connect to a remote database or read SUPABASE_URL.
#
# Usage (from repo root or anywhere):
#   scripts/test-068-settlement-privileges.sh

set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
DB="booki_068_priv_test"
MIGRATION="$ROOT/supabase/migrations/068_lock_settlement_rpcs.sql"
REVERSAL="$ROOT/supabase/migrations/016_ledger_v2_reversal_rpcs.sql"
PRIOR="$ROOT/supabase/migrations/063_one_active_settlement.sql"
DELETE_BOOKIE="$ROOT/supabase/migrations/025_delete_bookie_data_rpc.sql"
SQL_DIR="$ROOT/scripts/sql"
NIL="'00000000-0000-0000-0000-000000000000'::uuid"

for f in "$MIGRATION" "$PRIOR" "$REVERSAL" "$DELETE_BOOKIE"; do
    if [[ ! -f "$f" ]]; then
        echo "required file not found: $f" >&2; exit 1
    fi
done

# Static checks: 068 must not write data or grant client roles.
if grep -Eq 'UPDATE[[:space:]]+ledger_entries|DELETE[[:space:]]+FROM[[:space:]]+ledger_entries|INSERT[[:space:]]+INTO[[:space:]]+ledger_entries' "$MIGRATION"; then
    echo "068 must not write ledger_entries" >&2; exit 1
fi
# Comments document the GRANT a later client RPC must add. The migration
# itself must not issue one. supabase_admin may appear as a session_user
# the guard allows; it must not be the target of ALTER DEFAULT PRIVILEGES.
if grep -E 'GRANT EXECUTE .* TO (PUBLIC|anon|authenticated)' "$MIGRATION" | grep -vE '^[[:space:]]*--' >/dev/null; then
    echo "068 must not grant execute to anon, authenticated, or PUBLIC" >&2; exit 1
fi
if grep -E 'supabase_admin' "$MIGRATION" | grep -vE '^[[:space:]]*--' | grep -v 'session_user' >/dev/null; then
    echo "068 must not change supabase_admin default privileges" >&2; exit 1
fi
if ! grep -Eq 'ALTER DEFAULT PRIVILEGES FOR ROLE postgres$' "$MIGRATION"; then
    echo "068 must keep the global ALTER DEFAULT PRIVILEGES revoke" >&2; exit 1
fi
if ! grep -Eq 'IN SCHEMA public$' "$MIGRATION"; then
    echo "068 must also revoke schema-level default EXECUTE in public (S1)" >&2; exit 1
fi
echo "ok static checks"

run_psql() {
    # sudo drops PGPORT, and psql's default socket is 5432. On the Ubuntu
    # 26.04 runner the 17 cluster is created on the next free port (5433)
    # because another cluster already holds 5432, so the default socket is
    # missing. Pass the port, and the socket directory, explicitly.
    local -a conn=()
    if [[ -n "${PGPORT:-}" ]]; then
        conn=(-h /var/run/postgresql -p "$PGPORT")
    fi
    sudo -u postgres psql -v ON_ERROR_STOP=1 "${conn[@]}" "$@"
}

# The shell opens the file and psql reads stdin (-f -). psql itself runs as
# postgres via sudo, and that user cannot read the GitHub runner checkout.
run_psql_file() {
    local file="$1"
    shift
    run_psql "$@" -f - < "$file"
}

if ! run_psql -d postgres -Atc 'SELECT 1' >/dev/null; then
    echo "Local Postgres is not accepting peer connections." >&2
    echo "Start it with: sudo pg_ctlcluster 17 main start" >&2
    exit 1
fi

version_num="$(run_psql -d postgres -Atc 'SHOW server_version_num')"
version="$(run_psql -d postgres -Atc 'SHOW server_version')"
if (( version_num < 170000 || version_num >= 180000 )); then
    echo "Expected PostgreSQL 17, server reports: $version ($version_num)" >&2; exit 1
fi
echo "Local server: PostgreSQL $version"
echo "Database: $DB (created and dropped by this script)"

expect_fail() {
    local label="$1" needle="$2" sql="$3"
    local out code
    set +e
    out=$(run_psql -d "$DB" -v ON_ERROR_STOP=1 <<<"$sql" 2>&1)
    code=$?
    set -e
    if [[ $code -eq 0 ]]; then
        echo "FAIL $label: call was allowed" >&2; printf '%s\n' "$out" >&2; exit 1
    fi
    if ! grep -Eq "$needle" <<<"$out"; then
        echo "FAIL $label: expected /$needle/" >&2; printf '%s\n' "$out" >&2; exit 1
    fi
    echo "ok $label"
}

expect_ok() {
    local label="$1" needle="$2" sql="$3"
    local out
    out=$(run_psql -d "$DB" -q -v ON_ERROR_STOP=1 -At <<<"$sql" 2>&1)
    if ! grep -Eq "$needle" <<<"$out"; then
        echo "FAIL $label: expected /$needle/" >&2; printf '%s\n' "$out" >&2; exit 1
    fi
    echo "ok $label"
}

as_role() {
    local role="$1" jwt="$2" statement="$3"
    cat <<SQL
SET SESSION AUTHORIZATION authenticator;
SET ROLE ${role};
SELECT set_config('request.jwt.claim.role', '${jwt}', false);
SELECT set_config('request.jwt.claims', '{"role":"${jwt}"}', false);
${statement}
SQL
}

calls=(
    "settle_bet_tx|public.settle_bet_tx(uuid, uuid, text, text)|SELECT settle_bet_tx(${NIL}, NULL, '068-probe', 'manual');|Bet not found"
    "settle_parlay_tx|public.settle_parlay_tx(uuid, uuid, text, text, numeric, text, jsonb)|SELECT settle_parlay_tx(${NIL}, NULL, '068-probe', 'manual', NULL, NULL, NULL);|No bets found"
    "override_grade_tx|public.override_grade_tx(uuid, uuid, text, text, text)|SELECT override_grade_tx(${NIL}, NULL, 'win', '068 probe', '068-probe');|Bet not found"
    "reverse_settlement_tx|public.reverse_settlement_tx(uuid, uuid, text, text)|SELECT reverse_settlement_tx(${NIL}, NULL, '068 probe', '068-probe');|Bet not found"
    "mark_ticket_settled|public.mark_ticket_settled(uuid, timestamptz)|SELECT mark_ticket_settled(${NIL}, now()); SELECT 'mark_ok';|mark_ok"
    "delete_bookie_data|public.delete_bookie_data(uuid)|SELECT delete_bookie_data(${NIL}); SELECT 'del_ok';|del_ok"
)

run_psql -d postgres -c "DROP DATABASE IF EXISTS ${DB} WITH (FORCE);"
run_psql -d postgres -c "CREATE DATABASE ${DB};"

# Prod-like roles and default grants.
run_psql -d "$DB" -v ON_ERROR_STOP=1 <<'SQL'
DO $roles$
BEGIN
    IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'anon') THEN
        CREATE ROLE anon NOLOGIN NOINHERIT;
    END IF;
    IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'authenticated') THEN
        CREATE ROLE authenticated NOLOGIN NOINHERIT;
    END IF;
    IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'service_role') THEN
        CREATE ROLE service_role NOLOGIN NOINHERIT BYPASSRLS;
    END IF;
    IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'authenticator') THEN
        CREATE ROLE authenticator NOLOGIN NOINHERIT;
    END IF;
END
$roles$;
GRANT anon, authenticated, service_role TO authenticator;
GRANT USAGE ON SCHEMA public TO anon, authenticated, service_role, authenticator;
ALTER DEFAULT PRIVILEGES FOR ROLE postgres IN SCHEMA public
    GRANT EXECUTE ON FUNCTIONS TO anon, authenticated, service_role;
SQL

run_psql_file "$SQL_DIR/063_fixture.sql" -d "$DB"
run_psql_file "$REVERSAL" -d "$DB"
run_psql_file "$PRIOR" -d "$DB"
run_psql_file "$DELETE_BOOKIE" -d "$DB"

# Create the invites table so delete_bookie_data doesn't fail on a missing table.
run_psql -d "$DB" -v ON_ERROR_STOP=1 <<'SQL'
CREATE TABLE IF NOT EXISTS invites (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    bookie_id UUID REFERENCES bookies(id),
    invite_code TEXT,
    email TEXT,
    expires_at TIMESTAMPTZ,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
SQL

# Install a client function that simulates get_invite etc.
run_psql -d "$DB" -v ON_ERROR_STOP=1 <<'SQL'
CREATE OR REPLACE FUNCTION public.get_invite(p_code TEXT)
RETURNS TABLE (id UUID, bookie_name TEXT)
LANGUAGE sql SECURITY DEFINER SET search_path = public
AS $$ SELECT NULL::UUID, NULL::TEXT WHERE FALSE; $$;
GRANT EXECUTE ON FUNCTION public.get_invite(TEXT) TO anon, authenticated, service_role;

CREATE OR REPLACE FUNCTION public.get_user_bookie_id()
RETURNS UUID LANGUAGE sql SECURITY DEFINER STABLE
AS $$ SELECT NULL::UUID; $$;
GRANT EXECUTE ON FUNCTION public.get_user_bookie_id() TO anon, authenticated;

CREATE FUNCTION public._068_control() RETURNS integer
    LANGUAGE sql AS 'SELECT 1';
SQL

echo
echo "===== prod-like grants, before 068 ====="
run_psql -d "$DB" -c "
SELECT p.proname,
       has_function_privilege('anon', p.oid, 'EXECUTE') AS anon_exec,
       has_function_privilege('authenticated', p.oid, 'EXECUTE') AS auth_exec,
       has_function_privilege('service_role', p.oid, 'EXECUTE') AS svc_exec
  FROM pg_proc p
  JOIN pg_namespace n ON n.oid = p.pronamespace
 WHERE n.nspname = 'public'
   AND p.proname IN (
       'settle_bet_tx', 'settle_parlay_tx', 'override_grade_tx',
       'reverse_settlement_tx', 'mark_ticket_settled', 'delete_bookie_data',
       '_068_control'
   )
 ORDER BY 1;
"

# The hole must be real before the migration.
open_count="$(run_psql -d "$DB" -Atc "
SELECT count(*)
  FROM pg_proc p
  JOIN pg_namespace n ON n.oid = p.pronamespace
 WHERE n.nspname = 'public'
   AND p.proname IN (
       'settle_bet_tx', 'settle_parlay_tx', 'override_grade_tx',
       'reverse_settlement_tx', 'mark_ticket_settled', 'delete_bookie_data'
   )
   AND has_function_privilege('anon', p.oid, 'EXECUTE')
   AND has_function_privilege('authenticated', p.oid, 'EXECUTE');
")"
if [[ "$open_count" != "6" ]]; then
    echo "setup did not reproduce anon execute on all 6 functions (got $open_count)" >&2; exit 1
fi

expect_ok "anon can call settle_bet_tx before 068" "Bet not found" \
    "$(as_role anon anon "SELECT settle_bet_tx(${NIL}, NULL, '068-probe', 'manual');")"

ledger_before="$(run_psql -d "$DB" -Atc 'SELECT count(*) FROM ledger_entries')"
bets_before="$(run_psql -d "$DB" -Atc 'SELECT count(*) FROM bets')"

echo
echo "===== apply 068 (first run) ====="
run_psql_file "$MIGRATION" -d "$DB" --single-transaction

echo "===== apply 068 (re-run, must be idempotent) ====="
run_psql_file "$MIGRATION" -d "$DB"

echo
echo "===== 068_verify via DO block ====="
run_psql_file "$SQL_DIR/068_verify.sql" -d "$DB"
echo "ok 068_verify passed"

for spec in "${calls[@]}"; do
    IFS='|' read -r name signature statement needle <<<"$spec"
    expect_fail "anon denied $name" "permission denied for function $name" \
        "$(as_role anon anon "$statement")"
    expect_fail "authenticated denied $name" "permission denied for function $name" \
        "$(as_role authenticated authenticated "$statement")"
    expect_ok "service_role runs $name" "$needle" \
        "$(as_role service_role service_role "$statement")"
    expect_ok "postgres runs $name" "$needle" "
        SELECT set_config('request.jwt.claim.role', '', false);
        SELECT set_config('request.jwt.claims', '', false);
        $statement
    "
    # Even with a leaked grant, the in-body guard blocks the caller.
    run_psql -d "$DB" -c "GRANT EXECUTE ON FUNCTION ${signature} TO anon;"
    expect_fail "guard rejects anon on $name even with leaked grant" \
        "settlement RPC requires service_role" \
        "$(as_role anon anon "$statement")"
    run_psql -d "$DB" -c "REVOKE EXECUTE ON FUNCTION ${signature} FROM anon;"
done

# STAY functions must still be reachable.
expect_ok "get_invite still callable by anon" "^t$" "
    SELECT has_function_privilege('anon', 'public.get_invite(text)', 'EXECUTE');
"
expect_ok "get_user_bookie_id still callable by authenticated" "^t$" "
    SELECT has_function_privilege('authenticated', 'public.get_user_bookie_id()', 'EXECUTE');
"

# New functions created after 068 must be closed to anon.
expect_ok "_068_control (created before 068) keeps its anon grant" "^t$" "
    SELECT has_function_privilege('anon', 'public._068_control()', 'EXECUTE');
"
expect_ok "replacing a client function keeps the named anon grant" "^t$" "
    CREATE OR REPLACE FUNCTION public._068_control() RETURNS integer LANGUAGE sql AS 'SELECT 1';
    SELECT has_function_privilege('anon', 'public._068_control()', 'EXECUTE');
"
expect_ok "new postgres function after 068 is closed to anon" "^f$" "
    CREATE FUNCTION public._068_probe() RETURNS integer LANGUAGE sql AS 'SELECT 1';
    SELECT has_function_privilege('anon', 'public._068_probe()', 'EXECUTE');
"
expect_ok "new postgres function after 068 is closed to authenticated" "^f$" "
    SELECT has_function_privilege('authenticated', 'public._068_probe()', 'EXECUTE');
"
expect_ok "new postgres function after 068 stays open to service_role" "^t$" "
    SELECT has_function_privilege('service_role', 'public._068_probe()', 'EXECUTE');
"

# Inject a regression and confirm 068_verify catches it.
run_psql -d "$DB" -c "GRANT EXECUTE ON FUNCTION public.settle_bet_tx(uuid,uuid,text,text) TO anon;"
set +e
verify_out=$(run_psql_file "$SQL_DIR/068_verify.sql" -d "$DB" -v ON_ERROR_STOP=1 2>&1)
verify_code=$?
set -e
if [[ $verify_code -eq 0 ]]; then
    echo "FAIL: 068_verify did not raise on anon regression" >&2; exit 1
fi
echo "ok 068_verify raises on regression"
# Fix it.
run_psql -d "$DB" -c "REVOKE EXECUTE ON FUNCTION public.settle_bet_tx(uuid,uuid,text,text) FROM anon;"

ledger_after="$(run_psql -d "$DB" -Atc 'SELECT count(*) FROM ledger_entries')"
bets_after="$(run_psql -d "$DB" -Atc 'SELECT count(*) FROM bets')"
if [[ "$ledger_before" != "$ledger_after" || "$bets_before" != "$bets_after" ]]; then
    echo "calls changed ledger ($ledger_before -> $ledger_after) or bets ($bets_before -> $bets_after)" >&2; exit 1
fi
echo "ok no ledger or bet rows written ($ledger_after ledger, $bets_after bets)"

echo
echo "===== rollback of the open snapshot restores named grants, not PUBLIC ====="
run_psql_file "$SQL_DIR/068_rollback.sql" -d "$DB" --single-transaction
expect_ok "anon can call settle_bet_tx after rollback of an open snapshot" "Bet not found" \
    "$(as_role anon anon "SELECT settle_bet_tx(${NIL}, NULL, '068-probe', 'manual');")"
expect_ok "rollback did not grant PUBLIC execute on settle_bet_tx" "^f$" "
    SELECT COALESCE((
        SELECT proacl::text ~ '(^\\{|\\,)=X'
          FROM pg_proc p
          JOIN pg_namespace n ON n.oid = p.pronamespace
         WHERE n.nspname = 'public' AND p.proname = 'settle_bet_tx'
    ), false);
"
expect_ok "new function after rollback stays closed to anon" "^f$" "
    CREATE FUNCTION public._068_after_rollback() RETURNS integer LANGUAGE sql AS 'SELECT 1';
    SELECT has_function_privilege('anon', 'public._068_after_rollback()', 'EXECUTE');
"
expect_ok "new function after rollback stays closed to PUBLIC" "^f$" "
    SELECT has_function_privilege('public', 'public._068_after_rollback()', 'EXECUTE');
"

# The open snapshot above is not prod. Prod's snapshot is the Dec 4 stopgap:
# the 21 internal functions are service_role only, and the 6 STAY functions
# stay open. Re-snapshot that shape and prove the rollback leaves it intact.
echo
echo "===== rollback leaves the Dec 4 stopgap ACLs intact ====="
run_psql -d "$DB" -v ON_ERROR_STOP=1 <<'SQL'
DELETE FROM booki_internal._migration_068_snapshot;

DO $stubs$
DECLARE
    v_fn text;
    v_locked text[] := ARRAY[
        'settle_bet_tx', 'settle_parlay_tx', 'override_grade_tx',
        'reverse_settlement_tx', 'mark_ticket_settled',
        'settlement_ticket_lock', 'active_settlement_count',
        'reject_duplicate_active_settlement', 'delete_bookie_data',
        'call_auto_refresh_games', 'call_grade_player_props',
        'call_refresh_live_scores', 'call_send_followup_email',
        'call_sync_games', 'call_sync_player_props',
        'call_sync_player_props_mlb', 'get_dormant_organizers',
        'get_player_balance', 'validate_ledger_chain',
        'superseded_market_ids', 'enforce_player_self_update_columns'
    ];
    v_stay text[] := ARRAY[
        'get_event_player_props', 'get_invite', 'get_player_bookie_id',
        'get_player_id', 'get_user_bookie_id', 'is_bookie'
    ];
    v_oid oid;
    v_sig text;
BEGIN
    FOREACH v_fn IN ARRAY v_locked || v_stay LOOP
        IF NOT EXISTS (
            SELECT 1 FROM pg_proc p
            JOIN pg_namespace n ON n.oid = p.pronamespace
            WHERE n.nspname = 'public' AND p.proname = v_fn
        ) THEN
            EXECUTE format(
                'CREATE FUNCTION public.%I() RETURNS integer LANGUAGE sql AS ''SELECT 1''',
                v_fn
            );
        END IF;
    END LOOP;

    FOREACH v_fn IN ARRAY v_locked LOOP
        FOR v_oid IN
            SELECT p.oid FROM pg_proc p
            JOIN pg_namespace n ON n.oid = p.pronamespace
            WHERE n.nspname = 'public' AND p.proname = v_fn
        LOOP
            v_sig := v_oid::regprocedure::text;
            EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC, anon, authenticated', v_sig);
            EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO service_role', v_sig);
        END LOOP;
    END LOOP;

    FOREACH v_fn IN ARRAY v_stay LOOP
        FOR v_oid IN
            SELECT p.oid FROM pg_proc p
            JOIN pg_namespace n ON n.oid = p.pronamespace
            WHERE n.nspname = 'public' AND p.proname = v_fn
        LOOP
            v_sig := v_oid::regprocedure::text;
            -- Stopgap leaves these callable by name, not via PUBLIC.
            EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC', v_sig);
            EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO anon, authenticated, service_role', v_sig);
        END LOOP;
    END LOOP;
END
$stubs$;

-- A search_path 068 will overwrite and the rollback must put back.
ALTER FUNCTION public.settle_bet_tx(uuid, uuid, text, text)
    SET search_path = pg_catalog, public;
SQL

run_psql_file "$MIGRATION" -d "$DB" --single-transaction
run_psql_file "$SQL_DIR/068_rollback.sql" -d "$DB" --single-transaction

expect_fail "stopgap rollback: anon still denied settle_bet_tx" \
    "permission denied for function settle_bet_tx" \
    "$(as_role anon anon "SELECT settle_bet_tx(${NIL}, NULL, '068-probe', 'manual');")"
expect_ok "stopgap rollback: service_role still runs settle_bet_tx" "Bet not found" \
    "$(as_role service_role service_role "SELECT settle_bet_tx(${NIL}, NULL, '068-probe', 'manual');")"
expect_ok "stopgap rollback: get_invite stays open to anon" "^t$" "
    SELECT has_function_privilege('anon', 'public.get_invite(text)', 'EXECUTE');
"
expect_ok "stopgap rollback: get_user_bookie_id stays open to authenticated" "^t$" "
    SELECT has_function_privilege('authenticated', 'public.get_user_bookie_id()', 'EXECUTE');
"
expect_ok "stopgap rollback: no locked function is executable by anon" "^0$" "
    SELECT count(*)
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
           'superseded_market_ids', 'enforce_player_self_update_columns'
       )
       AND (
           has_function_privilege('anon', p.oid, 'EXECUTE')
           OR has_function_privilege('authenticated', p.oid, 'EXECUTE')
           OR proacl::text ~ '(^\\{|\\,)=X'
       );
"
expect_ok "stopgap rollback: all six STAY functions stay open to authenticated" "^6$" "
    SELECT count(DISTINCT p.proname)
      FROM pg_proc p
      JOIN pg_namespace n ON n.oid = p.pronamespace
     WHERE n.nspname = 'public'
       AND p.proname IN (
           'get_event_player_props', 'get_invite', 'get_player_bookie_id',
           'get_player_id', 'get_user_bookie_id', 'is_bookie'
       )
       AND has_function_privilege('authenticated', p.oid, 'EXECUTE')
       AND NOT (proacl::text ~ '(^\\{|\\,)=X');
"
expect_ok "stopgap rollback: settle_bet_tx search_path is the pre-068 value" "pg_catalog, public" "
    SELECT proconfig::text
      FROM pg_proc p
      JOIN pg_namespace n ON n.oid = p.pronamespace
     WHERE n.nspname = 'public' AND p.proname = 'settle_bet_tx';
"

run_psql_file "$MIGRATION" -d "$DB"
expect_fail "anon denied again after re-apply" "permission denied for function settle_bet_tx" \
    "$(as_role anon anon "SELECT settle_bet_tx(${NIL}, NULL, '068-probe', 'manual');")"
expect_ok "service_role still runs after re-apply" "Bet not found" \
    "$(as_role service_role service_role "SELECT settle_bet_tx(${NIL}, NULL, '068-probe', 'manual');")"

run_psql -d postgres -c "DROP DATABASE IF EXISTS ${DB} WITH (FORCE);"
run_psql -d postgres -v ON_ERROR_STOP=0 -c "
    DROP ROLE IF EXISTS authenticator;
    DROP ROLE IF EXISTS anon;
    DROP ROLE IF EXISTS authenticated;
    DROP ROLE IF EXISTS service_role;
" >/dev/null || true

echo
echo "Dropped ${DB}."
echo
echo "ALL CHECKS PASSED"
