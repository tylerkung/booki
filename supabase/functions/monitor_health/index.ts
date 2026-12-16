/**
 * Read-only health snapshot for an external monitor.
 *
 * Authenticated with the MONITOR_TOKEN secret, not a user JWT. There is no
 * supabase/config.toml in this repo, so deploy with --no-verify-jwt or the
 * gateway rejects the call before this code runs. See README.md.
 *
 * Does not call admin_query or admin_run_select. Queries are fixed selects
 * plus validate_ledger_chain, which is service-role only.
 */
import { createServiceClient } from '../_shared/supabase.ts';

import { createMonitorQueries } from './db.ts';
import { createRateLimiter, handleMonitorRequest } from './logic.ts';

const rateLimit = createRateLimiter();

Deno.serve((req) =>
  handleMonitorRequest(req, {
    secret: Deno.env.get('MONITOR_TOKEN') ?? '',
    rateLimit,
    queries: () => createMonitorQueries(createServiceClient()),
  })
);
