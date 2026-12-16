# Supabase Migrations

Track all SQL changes needed in Supabase when updating the app.

---

## How to Use

1. When making app changes that require database updates, add them here
2. Run the SQL in Supabase Dashboard > SQL Editor
3. Mark as completed with date

---

## Pending Migrations

### 072 — correct three parlay leg results (NOT APPLIED)

`supabase/migrations/072_correct_three_parlay_leg_results.sql` sets `bets.grade_result` on three rows and nothing else:

| leg | from | to |
|---|---|---|
| `62f2770d-c346-4dad-92d4-d1938cb26771` | win | loss |
| `04e56870-d4f5-479a-9d7b-f6eb5d0bf131` | push | loss |
| `f5df721b-b950-495e-b71e-8c1a345f0946` | push | win |

The `UPDATE` is guarded by id, ticket, settled parlay, and the current result, so a second run changes zero rows. The file raises if a ticket does not have exactly one active settlement or if any ledger, settlement_events, or event row changes. It does not insert or update `ledger_entries`. Paste the whole file into the SQL editor. Do not apply it from CI.

These five functions bundle the changed shared files (`espn_score.ts`, `parlay_leg_grade.ts`, `grade_dry_run.ts`). Merging does not deploy them. Every function in this repo is deployed with `--no-verify-jwt`.

```bash
supabase functions deploy auto_refresh_games --no-verify-jwt --project-ref vstfauqufwpdytmvjyfz
supabase functions deploy grade_bet --no-verify-jwt --project-ref vstfauqufwpdytmvjyfz
supabase functions deploy grade_dry_run --no-verify-jwt --project-ref vstfauqufwpdytmvjyfz
supabase functions deploy grade_player_props --no-verify-jwt --project-ref vstfauqufwpdytmvjyfz
supabase functions deploy refresh_live_scores --no-verify-jwt --project-ref vstfauqufwpdytmvjyfz
```

### 071 — backfill grade_result on early-lost parlay legs (NOT APPLIED)

`supabase/migrations/071_backfill_settled_parlay_leg_results.sql` is not part of the 065–070 order below. Do not apply it until the early-loss leg PR is merged, and do not apply it from CI.

It sets `bets.grade_result` (and `updated_at`) on settled parlay legs whose games are already final with both scores. It does not insert or update `ledger_entries`, `settlement_events`, or balances. Re-running it is safe. The file's preflight raises if any of the 23 known legs would get a result other than the one listed in the header (12 losses, 9 wins, 2 pushes). Seven legs with no score are left alone.

Apply by pasting the file into the SQL editor. The forward fix is the edge functions, not this file. Deploying the functions and applying 071 can happen in either order: both only fill a NULL `grade_result`.

```bash
supabase functions deploy refresh_live_scores --no-verify-jwt --project-ref vstfauqufwpdytmvjyfz
supabase functions deploy auto_refresh_games --no-verify-jwt --project-ref vstfauqufwpdytmvjyfz
supabase functions deploy grade_player_props --no-verify-jwt --project-ref vstfauqufwpdytmvjyfz
supabase functions deploy grade_bet --no-verify-jwt --project-ref vstfauqufwpdytmvjyfz
```

### Release PR (cursor/release-2026-12-04-0d42): apply in this order

Migrations 061–064 are **already applied** on prod. The release adds:
066 (moneyline bookmaker column), 067 (futures settlement RPCs), 068
(function-execute lockdown), and 069+ (new work from commits 4–7).

**Step 0: apply the Dec 4 stopgap** (if not already done — rizz applied it
2026-12-04). REVOKE EXECUTE FROM PUBLIC, anon, authenticated + GRANT to
service_role on the 21 internal functions. 068 is idempotent after it.

Apply each file by pasting it into the Supabase SQL editor one at a time, in this exact order. Run the verify query before moving on. **Do not use `supabase db push` or `supabase migration up`** — `schema_migrations` is empty on prod and either command would attempt to re-run every prior migration.

**Step 1:** Apply `supabase/migrations/065_submit_idempotency.sql`.
065 does not create a `bet_submissions` table. It adds columns on `idempotency_keys` and creates `claim_bet_submission` / `peek_bet_submission`.
Verify: `SELECT proname FROM pg_proc WHERE proname IN ('claim_bet_submission','peek_bet_submission');` — 2 rows. Then `SELECT player_id FROM idempotency_keys LIMIT 1;` — must not error.

**Step 2:** Apply `supabase/migrations/066_market_bookmaker.sql`.
Verify: `SELECT bookmaker FROM markets LIMIT 1;`

**Step 3:** Apply `supabase/migrations/067_outright_results.sql`.
Verify: `SELECT proname FROM pg_proc WHERE proname IN ('settle_outright_tx','grade_and_settle_bet_tx','reverse_outright_tx');` — 3 rows.

Deploy after 067 (`outright.ts` / `settle_tx.ts` / `grading.ts` need `grade_and_settle_bet_tx`):
```bash
supabase functions deploy grade_bet --no-verify-jwt --project-ref vstfauqufwpdytmvjyfz
supabase functions deploy settle_outright --no-verify-jwt --project-ref vstfauqufwpdytmvjyfz
supabase functions deploy settle_parlay --no-verify-jwt --project-ref vstfauqufwpdytmvjyfz
supabase functions deploy refresh_live_scores --no-verify-jwt --project-ref vstfauqufwpdytmvjyfz
```

Deploy after 065 and 066 (`submit_claim.ts` needs 065 `claim_bet_submission` RPC; `h2h.ts` reads 066 `markets.bookmaker`):
```bash
supabase functions deploy submit_bet --no-verify-jwt --project-ref vstfauqufwpdytmvjyfz
supabase functions deploy submit_bets --no-verify-jwt --project-ref vstfauqufwpdytmvjyfz
supabase functions deploy submit_parlay --no-verify-jwt --project-ref vstfauqufwpdytmvjyfz
```

**Step 4:** Apply `supabase/migrations/068_lock_settlement_rpcs.sql`.
Verify: run `scripts/sql/068_verify.sql` (no RAISE).
Rollback: `scripts/sql/068_rollback.sql`.
No edge-function deploy required; all callers already use service_role.

**Step 5:** Apply `supabase/migrations/069_events_no_odds_since.sql`.
Verify: `SELECT no_odds_since FROM events LIMIT 1;`

**Step 6:** Apply `supabase/migrations/070_superseded_main_lines_only.sql`.

Deploy after 066 and 069 (`sync_games` and `auto_refresh_games` both need 066 and 069 first; `auto_refresh_games` also needs 067):
```bash
supabase functions deploy sync_games --no-verify-jwt --project-ref vstfauqufwpdytmvjyfz
supabase functions deploy auto_refresh_games --no-verify-jwt --project-ref vstfauqufwpdytmvjyfz
```

**New function rule**: after 068 is applied, every new function in `public`
that is a client RPC or RLS helper needs an explicit
`GRANT EXECUTE ON FUNCTION <name>(<args>) TO anon, authenticated;`.
068 revokes default EXECUTE both globally and `IN SCHEMA public`. The
global form alone does not stick: prod's schema-level default adds anon
and authenticated back. Forgetting the explicit grant fails closed:
PostgREST returns 401.

### 068 — function-execute lockdown (from this PR, commit 1)

Revokes EXECUTE from PUBLIC, anon, and authenticated for all 21 internal
functions and re-asserts service_role grants. Injects
`assert_settlement_service_role()` into six functions: `settle_bet_tx`,
`settle_parlay_tx`, `override_grade_tx`, `reverse_settlement_tx`,
`mark_ticket_settled`, and `delete_bookie_data`. Outright settlement uses
067's `assert_futures_settler`, not this guard. Sets
`search_path = public, pg_temp` on the locked functions. Revokes default
EXECUTE globally and `IN SCHEMA public` (the global form alone leaves
prod's schema-level default in place). Does not alter `supabase_admin`
default privileges. The 6 client-callable STAY functions are untouched
by the revoke.

The ACL snapshot is `booki_internal._migration_068_snapshot` (not public),
with RLS on and no privileges for anon or authenticated.

Apply after 067. Safe to apply on a database that already has the Dec 4
stopgap applied — the migration is idempotent.

Rollback: `scripts/sql/068_rollback.sql` restores the snapshotted ACLs.
On prod that snapshot is the Dec 4 stopgap (21 locked, 6 STAY open), not
the pre-stopgap state, and it does not grant PUBLIC. `search_path` is
restored from the snapshot. Verify with `scripts/sql/068_verify.sql`
(it raises on any regression). Do not probe the guard with
`SET ROLE anon; SELECT assert_settlement_service_role();` and expect
`P0001`: anon has no EXECUTE, so Postgres raises `42501 permission denied
for function` before the body runs. In the SQL editor, `session_user` is
postgres, and the guard returns without error for postgres.

### 067 — outright/futures settlement (from this PR, commit 2)

Adds `outright_results` table, `settle_outright_tx`,
`grade_and_settle_bet_tx`, and `reverse_outright_tx`. All new RPCs are
locked to service_role. 067 does not replace any of the five legacy
settlement functions. Apply before 068.

### 069 — events.no_odds_since (from this PR, commit 4)

Additive. Adds nullable `events.no_odds_since TIMESTAMPTZ`. Tracks the
first run sync_games found an upcoming event absent from the API feed.
After 2+ run cycles (~8h) the event's non-bet markets are set bettable=false.
Apply before deploying the new `sync_games`. No new RPCs or policies.

### 066 — markets.bookmaker column (from this PR, commit 3)

Additive. Adds nullable `markets.bookmaker`. Apply before deploying the
new `sync_games` and `auto_refresh_games`.

### Applied migrations (063–061)

Applied on prod 2026-12-04:
- 064 — markets.main_line + superseded_market_ids fix
- 063 — one active settlement per bet/ticket
- 062 — bets prop snapshot columns
- 061 — RLS on user_agreements + idempotency_keys

### The Odds API Integration

**Required for:** PRD - Odds API Integration (when implemented)

```sql
-- Add fields to events table for API tracking and scores
ALTER TABLE events
ADD COLUMN IF NOT EXISTS external_id TEXT,
ADD COLUMN IF NOT EXISTS external_source TEXT,
ADD COLUMN IF NOT EXISTS last_odds_update TIMESTAMPTZ,
ADD COLUMN IF NOT EXISTS home_score INTEGER,
ADD COLUMN IF NOT EXISTS away_score INTEGER;

-- Index for faster lookups by external_id
CREATE INDEX IF NOT EXISTS idx_events_external_id ON events(external_id);
```

---

## Completed Migrations

### 061 — RLS on user_agreements and idempotency_keys (applied)

Applied. `supabase/migrations/061_enable_rls_agreements_and_idempotency.sql`
turns RLS on for both tables and revokes anon/authenticated grants. It does
not deploy any function. Rollback and the post-apply checks are in the pull
request. `scripts/test-061-rls.sh` repeats them on a throwaway local Postgres
17 database. Migrations 064, 063, and 062 are applied on prod (applied 2026-12-04).

> **Note:** this file records migrations narratively and stopped being updated
> around 030. The repo's `supabase/migrations/` directory is the authoritative
> list — it runs through 070. 061–064 are applied. 065–070 are pending this release.
> `scripts/check-migrations.py` verifies numbering.
> The entries below cover the most recent work; older gaps are not backfilled.

### 2026-08-28: MLB Player Props (056–058)

**056 — multi-sport identity.** `bdl_teams` and `bdl_players` primary keys become
`(sport, id)`. balldontlie numbers teams from 1 within each sport, and 29 of the
30 MLB team ids are already an NFL team — seeding MLB against a single-column key
would have rewritten NFL rows rather than failing. Adds `markets.subject_sport`
so the subject FK stays a real constraint, and seeds the 30 MLB teams (the
Athletics are the one name the two sources disagree on).

**057 — `markets.bettable`.** FALSE when a market can be priced and shown but not
graded. MLB props are the first case: the Odds API quotes them, balldontlie has
no MLB statlines on this plan. Also widens `get_event_player_props` to return
`subject_sport` and `bettable` — note the RPC needs `DROP FUNCTION` first, since
`CREATE OR REPLACE` cannot change a return type (`42P13`).

**058 — MLB props cron.** `call_sync_player_props_mlb()` posting `sport=MLB`,
scheduled every 3h at `:25`. URL written out in full, never from
`current_setting()`.

### 2026-08-27: Invite Lookup, Attribution & Onboarding (051–055)

**051 — attribution.** `user_attribution` (first-touch UTM/referrer/click ids)
and a formalised `onboarding_responses`, plus the `attribution_overview` view.

**052 — `get_invite(p_code)`.** Public, throttled, single-code invite lookup so
the invite page stops validating codes by shape. Returns a display projection
only — never `bookie_id` or the invitee email. **Migration 010's
`invites_select_by_code ... USING (true)` is deliberately NOT dropped**: iOS still
reads the table directly pre-login, so dropping it breaks shipped builds. Tracked
as B9 in `tasks/ios-pending.md`.

**053–055 — onboarding storage.** `UNIQUE(auth_user_id)` on
`onboarding_responses` (the view LEFT JOINs it without aggregating, so a
duplicate row silently doubles that user), `completed` defaulting FALSE, and the
four answer columns made nullable to match what migration 051 always claimed —
they had been NOT NULL on the live table, which silently broke every skip.


### 2026-02-23: Invites Table

**Required for:** Member Invite Redesign (invite lifecycle tracking)

```sql
-- Create invites table for bookie-to-player invite flow
CREATE TABLE IF NOT EXISTS invites (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    bookie_id UUID NOT NULL REFERENCES bookies(id) ON DELETE CASCADE,
    invite_code TEXT UNIQUE NOT NULL,
    email TEXT,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    expires_at TIMESTAMPTZ NOT NULL,
    claimed_at TIMESTAMPTZ,
    claimed_by_player_id UUID REFERENCES players(id) ON DELETE SET NULL,
    version INT NOT NULL DEFAULT 0
);

-- Index on invite_code for fast lookups
CREATE INDEX IF NOT EXISTS idx_invites_invite_code ON invites(invite_code);

-- Index for bookie's invite list
CREATE INDEX IF NOT EXISTS idx_invites_bookie_id ON invites(bookie_id);

-- Enable RLS
ALTER TABLE invites ENABLE ROW LEVEL SECURITY;

-- RLS: Bookies can SELECT own invites
CREATE POLICY invites_select_own ON invites
    FOR SELECT
    USING (bookie_id IN (SELECT id FROM bookies WHERE auth_user_id = auth.uid()));

-- RLS: Bookies can INSERT own invites
CREATE POLICY invites_insert_own ON invites
    FOR INSERT
    WITH CHECK (bookie_id IN (SELECT id FROM bookies WHERE auth_user_id = auth.uid()));

-- No UPDATE/DELETE policies — Edge Functions use service role for claiming
```

### Invites Public Validation Policy

**Required for:** Member Invite Redesign (invite code validation by unauthenticated users)

```sql
-- Allow anyone to look up invites by code (for InviteClaimView validation)
CREATE POLICY invites_select_by_code ON invites
    FOR SELECT
    USING (true);
```

### 2026-01-29: Cron Jobs for Auto Refresh

**Required for:** PRD - Automatic Server-Side Odds & Score Refresh (scheduled triggers)

This migration creates pg_cron jobs that call the `auto_refresh_games` Edge Function twice daily.

**Setup Instructions:**

1. **Enable extensions** in Supabase Dashboard:
   - Go to Database > Extensions
   - Enable `pg_cron` (for scheduled jobs)
   - Enable `pg_net` (for HTTP requests)

2. **Set the Edge Function base URL:**
   ```sql
   ALTER DATABASE postgres SET app.edge_function_base_url =
       'https://YOUR_PROJECT_REF.supabase.co/functions/v1';
   ```
   Replace `YOUR_PROJECT_REF` with your actual project reference (found in Settings > General).

3. **Store the service role key in vault:**
   ```sql
   SELECT vault.create_secret('your-service-role-key', 'service_role_key');
   ```
   The service role key is found in Settings > API > `service_role` (secret).

4. **Run the migration** in SQL Editor.

5. **Verify jobs are scheduled:**
   ```sql
   SELECT jobname, schedule, active FROM cron.job WHERE jobname LIKE 'auto-refresh%';
   ```

6. **Monitor job execution:**
   ```sql
   SELECT * FROM cron.job_run_details ORDER BY start_time DESC LIMIT 10;
   ```

**Schedule:**
- Morning: 17:00 UTC (09:00 PT / 12:00 ET) - `'0 17 * * *'`
- Afternoon: 21:00 UTC (13:00 PT / 16:00 ET) - `'0 21 * * *'`

**Troubleshooting:**
- If jobs aren't running, verify extensions are enabled
- Check `cron.job_run_details` for error messages
- Ensure the service role key is correctly stored in vault
- Verify the Edge Function URL is correct

```sql
-- Enable extensions
CREATE EXTENSION IF NOT EXISTS pg_cron;
CREATE EXTENSION IF NOT EXISTS pg_net;

-- Wrapper function to call Edge Function
CREATE OR REPLACE FUNCTION call_auto_refresh_games()
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
AS $$
DECLARE
    edge_function_url TEXT;
    service_key TEXT;
BEGIN
    edge_function_url := current_setting('app.edge_function_base_url', true)
        || '/auto_refresh_games';

    SELECT decrypted_secret INTO service_key
    FROM vault.decrypted_secrets
    WHERE name = 'service_role_key';

    IF service_key IS NULL THEN
        RAISE WARNING 'Service role key not found in vault. Auto-refresh skipped.';
        RETURN;
    END IF;

    PERFORM net.http_post(
        url := edge_function_url,
        headers := jsonb_build_object(
            'Content-Type', 'application/json',
            'Authorization', 'Bearer ' || service_key
        ),
        body := '{}'::jsonb
    );
END;
$$;

-- Schedule morning refresh (17:00 UTC)
SELECT cron.schedule(
    'auto-refresh-morning',
    '0 17 * * *',
    $$SELECT call_auto_refresh_games()$$
);

-- Schedule afternoon refresh (21:00 UTC)
SELECT cron.schedule(
    'auto-refresh-afternoon',
    '0 21 * * *',
    $$SELECT call_auto_refresh_games()$$
);
```

### 2026-01-29: Auto Refresh Timestamp Fields

**Required for:** PRD - Automatic Server-Side Odds & Score Refresh (auto_refresh_games Edge Function)

```sql
-- Add auto-refresh timestamp fields to events table
ALTER TABLE events
ADD COLUMN IF NOT EXISTS last_auto_odds_refresh TIMESTAMPTZ,
ADD COLUMN IF NOT EXISTS last_auto_score_refresh TIMESTAMPTZ;
```

### 2026-01-29: Audit Events Table

**Required for:** Phase - Server Authority & Legal Acknowledgment (Audit Trail & Dispute Resolution)

```sql
-- Create audit_events table for comprehensive audit logging
CREATE TABLE IF NOT EXISTS audit_events (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    bookie_id UUID REFERENCES bookies(id) ON DELETE CASCADE NOT NULL,
    actor_user_id UUID REFERENCES auth.users(id) ON DELETE SET NULL,
    entity_type TEXT NOT NULL,
    entity_id UUID NOT NULL,
    action_type TEXT NOT NULL,
    previous_state JSONB,
    new_state JSONB NOT NULL,
    reason TEXT,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- Index for fast lookups by entity (bookie_id, entity_type, entity_id)
CREATE INDEX IF NOT EXISTS idx_audit_events_entity ON audit_events(bookie_id, entity_type, entity_id);

-- Index for timeline queries (bookie_id, created_at)
CREATE INDEX IF NOT EXISTS idx_audit_events_timeline ON audit_events(bookie_id, created_at);

-- Enable RLS
ALTER TABLE audit_events ENABLE ROW LEVEL SECURITY;

-- RLS Policy: Bookies can only SELECT their own audit events
CREATE POLICY audit_events_select_own ON audit_events
    FOR SELECT
    USING (bookie_id IN (SELECT id FROM bookies WHERE auth_user_id = auth.uid()));

-- No INSERT/UPDATE/DELETE policies - Edge Functions use service role
```

### 2026-01-27: Bets accepted_at Column

**Required for:** Phase - Server Authority & Legal Acknowledgment (accept_bet Edge Function)

```sql
-- Add accepted_at column to bets table for tracking when bets are accepted by bookies
ALTER TABLE bets ADD COLUMN IF NOT EXISTS accepted_at TIMESTAMPTZ;
```

### 2026-01-27: Idempotency Keys Table

**Required for:** Phase - Server Authority & Legal Acknowledgment (Edge Functions)

```sql
-- Create idempotency_keys table for Edge Functions deduplication
CREATE TABLE IF NOT EXISTS idempotency_keys (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    key TEXT NOT NULL,
    operation TEXT NOT NULL,
    response TEXT NOT NULL,
    user_id UUID REFERENCES auth.users(id) ON DELETE CASCADE,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    expires_at TIMESTAMPTZ NOT NULL DEFAULT (NOW() + INTERVAL '24 hours'),
    UNIQUE(key, operation)
);

-- Indexes
CREATE INDEX IF NOT EXISTS idx_idempotency_keys_key_operation ON idempotency_keys(key, operation);
CREATE INDEX IF NOT EXISTS idx_idempotency_keys_expires_at ON idempotency_keys(expires_at);

-- NO RLS - Service role access only from Edge Functions
```

### 2026-01-27: User Agreements Table

**Required for:** Phase - Server Authority & Legal Acknowledgment (ToS)

```sql
-- Create user_agreements table for storing legal acknowledgments
CREATE TABLE IF NOT EXISTS user_agreements (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id UUID REFERENCES auth.users(id) ON DELETE CASCADE NOT NULL,
    role TEXT NOT NULL CHECK (role IN ('bookie', 'player')),
    version TEXT NOT NULL,
    accepted_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    ip_address TEXT,
    user_agent TEXT
);

-- Indexes
CREATE INDEX IF NOT EXISTS idx_user_agreements_user_id ON user_agreements(user_id);
CREATE INDEX IF NOT EXISTS idx_user_agreements_version ON user_agreements(version);

-- Enable RLS
ALTER TABLE user_agreements ENABLE ROW LEVEL SECURITY;

-- RLS Policies: Users can only SELECT their own, INSERT their own, no UPDATE/DELETE
CREATE POLICY user_agreements_select_own ON user_agreements
    FOR SELECT USING (user_id = auth.uid());

CREATE POLICY user_agreements_insert_own ON user_agreements
    FOR INSERT WITH CHECK (user_id = auth.uid());
```

### 2026-01-25: Player Invite System

**Required for:** Phase 4 - Player Invites feature

```sql
-- Add invite columns to players table
ALTER TABLE players
ADD COLUMN IF NOT EXISTS invite_code TEXT,
ADD COLUMN IF NOT EXISTS invite_code_generated_at TIMESTAMPTZ,
ADD COLUMN IF NOT EXISTS invite_code_expires_at TIMESTAMPTZ,
ADD COLUMN IF NOT EXISTS claimed_at TIMESTAMPTZ,
ADD COLUMN IF NOT EXISTS auth_user_id UUID;
```

### 2026-01-25: Fix Players RLS Policy

**Required for:** Allow bookies to sync players

```sql
-- Drop old restrictive policy
DROP POLICY IF EXISTS "Bookies can manage their own players" ON players;

-- Create policy that validates bookie exists
CREATE POLICY "Bookies can manage their own players"
ON players FOR ALL
USING (
  bookie_id IN (SELECT id FROM bookies)
)
WITH CHECK (
  bookie_id IN (SELECT id FROM bookies)
);
```

### 2026-01-25: Add ticket_id to Bets

**Required for:** Ticket grouping feature

```sql
ALTER TABLE bets
ADD COLUMN IF NOT EXISTS ticket_id UUID;
```

### 2026-01-25: Create Markets Table

**Required for:** Game detail view with multiple markets

```sql
CREATE TABLE IF NOT EXISTS markets (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    bookie_id UUID NOT NULL REFERENCES bookies(id),
    event_id UUID NOT NULL REFERENCES events(id),
    type TEXT NOT NULL,
    side_a TEXT NOT NULL,
    side_b TEXT NOT NULL,
    odds_a INTEGER NOT NULL,
    odds_b INTEGER NOT NULL,
    version INTEGER DEFAULT 1,
    created_at TIMESTAMPTZ DEFAULT NOW(),
    updated_at TIMESTAMPTZ DEFAULT NOW()
);

ALTER TABLE markets ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Bookies can manage their own markets" ON markets;

CREATE POLICY "Bookies can manage their own markets"
ON markets FOR ALL
USING (bookie_id IN (SELECT id FROM bookies))
WITH CHECK (bookie_id IN (SELECT id FROM bookies));
```

---

## Future Migrations (Not Yet Needed)

### Settlement Tables

```sql
-- settlement_periods table
CREATE TABLE IF NOT EXISTS settlement_periods (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    bookie_id UUID NOT NULL REFERENCES bookies(id),
    start_date DATE NOT NULL,
    end_date DATE NOT NULL,
    status TEXT DEFAULT 'open',
    created_at TIMESTAMPTZ DEFAULT NOW()
);

-- player_settlements table
CREATE TABLE IF NOT EXISTS player_settlements (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    bookie_id UUID NOT NULL REFERENCES bookies(id),
    settlement_period_id UUID REFERENCES settlement_periods(id),
    player_id UUID REFERENCES players(id),
    amount DECIMAL,
    status TEXT DEFAULT 'pending',
    created_at TIMESTAMPTZ DEFAULT NOW()
);
```

---

## Notes

- Always test migrations on a dev/staging environment first
- RLS policies use `bookie_id IN (SELECT id FROM bookies)` pattern for multi-tenant isolation
- The app skips tables that don't exist (see console: "Skipping X - table not yet in database schema")
