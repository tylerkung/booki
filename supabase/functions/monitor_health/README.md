# monitor_health

Read-only health endpoint for an external monitor. It returns counts and timestamps. It does not return rows, emails, names, or ids, and it does not write.

This function does not go through `admin_query`. The checks follow the same questions as that function's `data_quality` and `overview` views, using fixed selects on the service-role client and the service-role-only `validate_ledger_chain` RPC. It never calls `admin_run_select`.

There is no browser client. The function does not send CORS headers and does not treat `OPTIONS` as a preflight.

## Deploy

This repo has no `supabase/config.toml`, so `verify_jwt` cannot be turned off in config. Deploy with `--no-verify-jwt`. The function does not read a user JWT. Tyler deploys this himself; merging does not deploy it.

```bash
supabase functions deploy monitor_health --no-verify-jwt --project-ref vstfauqufwpdytmvjyfz
```

Set the secret before the first call. Generate the value locally and keep it out of git. An unset or empty `MONITOR_TOKEN` makes every request return 404.

```bash
supabase secrets set MONITOR_TOKEN="$(openssl rand -base64 32)" --project-ref vstfauqufwpdytmvjyfz
```

## Call

```bash
curl -sS -D - \
  -H "apikey: $SUPABASE_ANON_KEY" \
  -H "x-monitor-token: $MONITOR_TOKEN" \
  "https://vstfauqufwpdytmvjyfz.supabase.co/functions/v1/monitor_health"
```

`apikey` is only for the Supabase gateway. Authorization is the `x-monitor-token` header, compared in constant time to `MONITOR_TOKEN`. A missing, wrong, or empty secret returns **404** with an empty body. The token is not logged.

| Status | When |
| --- | --- |
| 200 | Token accepted. Body is the snapshot below, even when a section failed. |
| 404 | Secret unset or empty, or the token is missing or wrong. Empty body. |
| 405 | Token accepted, method is not GET. `Allow: GET`. |
| 429 | More than 30 accepted requests in a rolling minute on this isolate. `{"error":"rate_limited"}`. |

Responses that carry a body use `Content-Type: application/json` and `Cache-Control: no-store`. The rate limit is in-memory per isolate. Supabase can run more than one isolate, so the ceiling is per instance, not global.

## Response

`version` is `1`. `generated_at` is the server time in UTC (`YYYY-MM-DDTHH:mm:ss.sssZ`).

Top-level `ok` is false when any section has `ok: false`. A section failure sets that section's `ok` to false, adds a short `error`, and sets that section's metrics to `null`. The other sections are still filled in. HTTP status stays 200. A finished check that counted zero problems stays `ok: true` with numeric zeros. `null` means the check did not finish.

```json
{
  "ok": true,
  "generated_at": "2026-12-14T02:24:00.000Z",
  "version": 1,
  "db": {"ok": true, "latency_ms": 0},
  "auth": {"ok": true},
  "odds": {
    "ok": true,
    "latest_market_update": "2026-12-14T02:00:00.000Z",
    "latest_event_odds_update": "2026-12-14T02:00:00.000Z",
    "upcoming_events": 0,
    "upcoming_events_without_odds": 0,
    "minutes_since_last_odds_update": 0
  },
  "games": {
    "ok": true,
    "past_start_still_scheduled": 0,
    "final_missing_scores": 0,
    "duplicate_external_ids": 0
  },
  "ledger": {"ok": true, "chains_checked": 0, "chain_failures": 0},
  "picks": {"ok": true, "referencing_missing_event": 0, "ungraded_past_final": 0},
  "invites": {"ok": true, "expired_bearer_invites": 0}
}
```

| Field | Source |
| --- | --- |
| `db.latency_ms` | Round trip of `select id from events limit 1` on the service-role client. The id is not returned. |
| `auth` | `auth.admin.listUsers` page size 1. The user payload is discarded. Failure is `auth unreachable`. |
| `odds.latest_market_update` | Newest `markets.updated_at`. Null when the table has no timestamp. |
| `odds.latest_event_odds_update` | Newest `events.last_odds_update`. |
| `odds.minutes_since_last_odds_update` | Whole minutes since `events.last_odds_update`. Null when that column's newest value is null. Not derived from `markets.updated_at`. |
| `odds.upcoming_events` | `events` with `status = 'scheduled'`, `start_time` in the future, `away_team <> 'Outright'`. |
| `odds.upcoming_events_without_odds` | That same set where `events.no_odds_since` is not null (migration 069). |
| `games.past_start_still_scheduled` | `status = 'scheduled'`, `start_time` older than 6 hours, `away_team <> 'Outright'`. Same rule as `admin_query` data_quality `stale_scheduled`. |
| `games.final_missing_scores` | `status = 'final'`, `away_team <> 'Outright'`, `home_score` or `away_score` is null. Outrights are excluded because a future has no score. The integer score columns are the ones grading reads; `events.final_score` is not used. |
| `games.duplicate_external_ids` | Count of `events.external_id` values that appear on more than one row. Migration 032's unique index makes this 0 while it holds. A scan that passes 100,000 rows fails the section instead of reporting a partial 0. |
| `ledger.chains_checked` | Distinct `(bookie_id, player_id)` pairs in `ledger_entries`. |
| `ledger.chain_failures` | Pairs whose `validate_ledger_chain` verdict is `valid: false`. An RPC error fails the section (`ok: false`) and does not increment this counter. Pair ids are not included. |
| `picks.referencing_missing_event` | `bets` whose `event_id` is not null and does not match an `events.id`. `bets.event_id` is text, so the comparison is lowercased. Non-UUID values count as missing. |
| `picks.ungraded_past_final` | Those bets with `status` `pending` or `accepted` whose event `status` is `final`. |
| `invites.expired_bearer_invites` | `invites` with `email` null, `claimed_at` null, and `expires_at` before now. Addressed invites are not counted. This is the raw table count, including test rows. |

Each PostgREST call and each `validate_ledger_chain` call aborts after 8 seconds. Ledger checks run four at a time and stop the section past 2,000 distinct pairs.
