/**
 * Request handling for monitor_health.
 *
 * No database client and no Deno globals live here, so the token check, the
 * method check, and the response shape can be exercised with a mock query
 * layer under `node --test`. The edge entrypoint and the SQL live next to
 * this file. Nothing in this module writes, and nothing in it calls
 * admin_query or admin_run_select.
 */

export const RESPONSE_VERSION = 1;

/** Same window as admin_query's "past start still scheduled" check. */
export const STALE_SCHEDULED_GRACE_MS = 6 * 60 * 60 * 1000;

export const QUERY_TIMEOUT_MS = 8_000;

const RATE_LIMIT = 30;
const RATE_WINDOW_MS = 60_000;
const MAX_ERROR_LEN = 180;
const MAX_TOKEN_LEN = 512;

const JSON_HEADERS = {
  'Content-Type': 'application/json',
  'Cache-Control': 'no-store',
};

export interface MonitorQueries {
  dbPing(): Promise<void>;
  authPing(): Promise<void>;
  latestMarketUpdate(): Promise<string | null>;
  latestEventOddsUpdate(): Promise<string | null>;
  countUpcomingEvents(nowIso: string): Promise<number>;
  countUpcomingWithoutOdds(nowIso: string): Promise<number>;
  countPastStartStillScheduled(cutoffIso: string): Promise<number>;
  countFinalMissingScores(): Promise<number>;
  countDuplicateExternalIds(): Promise<number>;
  checkLedgerChains(): Promise<{ chains_checked: number; chain_failures: number }>;
  countPickHealth(): Promise<{ referencing_missing_event: number; ungraded_past_final: number }>;
  countExpiredBearerInvites(nowIso: string): Promise<number>;
}

export interface RateLimiter {
  allow(nowMs: number): boolean;
}

export function createRateLimiter(limit = RATE_LIMIT, windowMs = RATE_WINDOW_MS): RateLimiter {
  const hits: number[] = [];
  return {
    allow(nowMs: number): boolean {
      const cutoff = nowMs - windowMs;
      while (hits.length > 0 && hits[0] <= cutoff) hits.shift();
      if (hits.length >= limit) return false;
      hits.push(nowMs);
      return true;
    },
  };
}

/**
 * Constant-time string compare. A length mismatch still walks the longer
 * input (capped by the caller) so the secret's length is not the thing that
 * decides how long the loop runs.
 */
export function timingSafeEqualString(left: string, right: string): boolean {
  const enc = new TextEncoder();
  const a = enc.encode(left);
  const b = enc.encode(right);
  const n = Math.max(a.length, b.length);
  let diff = a.length === b.length ? 0 : 1;
  for (let i = 0; i < n; i++) {
    diff |= (a[i] ?? 0) ^ (b[i] ?? 0);
  }
  return diff === 0;
}

/**
 * True only when a non-empty MONITOR_TOKEN matches the header.
 * An unset or empty secret never matches, including an empty header.
 */
export function monitorTokenAccepted(secret: string | null | undefined, provided: string | null): boolean {
  const presented = provided ?? '';
  if (presented.length > MAX_TOKEN_LEN) return false;
  const expected = secret ?? '';
  if (expected.length === 0) {
    timingSafeEqualString('monitor-token-unset', presented);
    return false;
  }
  return timingSafeEqualString(expected, presented);
}

export function staleScheduledCutoff(now: Date): string {
  return new Date(now.getTime() - STALE_SCHEDULED_GRACE_MS).toISOString();
}

export function minutesSince(iso: string | null, now: Date): number | null {
  if (iso == null) return null;
  const parsed = Date.parse(iso);
  if (!Number.isFinite(parsed)) throw new Error('invalid odds timestamp');
  return Math.max(0, Math.floor((now.getTime() - parsed) / 60_000));
}

export function toIsoTimestamp(value: string | null): string | null {
  if (value == null) return null;
  const parsed = Date.parse(value);
  if (!Number.isFinite(parsed)) throw new Error('invalid timestamp');
  return new Date(parsed).toISOString();
}

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Number of external_id values that occur on more than one event row. */
/** validate_ledger_chain returns `{ valid: boolean }`. Anything else is a failed check. */
export function ledgerChainIsValid(data: unknown): boolean {
  let verdict: unknown = data;
  if (typeof data === 'string') {
    try {
      verdict = JSON.parse(data);
    } catch {
      throw new Error('ledger chain returned no verdict');
    }
  }
  if (!verdict || typeof verdict !== 'object' || !('valid' in verdict)) {
    throw new Error('ledger chain returned no verdict');
  }
  const valid = (verdict as { valid: unknown }).valid;
  if (typeof valid !== 'boolean') throw new Error('ledger chain returned no verdict');
  return valid;
}

export function countDuplicateGroups(ids: readonly string[]): number {
  const counts = new Map<string, number>();
  for (const id of ids) counts.set(id, (counts.get(id) ?? 0) + 1);
  let groups = 0;
  for (const n of counts.values()) {
    if (n > 1) groups++;
  }
  return groups;
}

/**
 * Picks whose event_id does not match an events.id, and open picks whose
 * event is already final. bets.event_id is text; comparison is case-insensitive.
 * A missing event is not also counted as ungraded.
 */
export function summarizePicks(
  bets: readonly { event_id: string | null; status: string }[],
  events: readonly { id: string; status: string }[],
): { referencing_missing_event: number; ungraded_past_final: number } {
  const statusById = new Map<string, string>();
  for (const event of events) {
    if (event.id) statusById.set(event.id.toLowerCase(), event.status);
  }
  let missing = 0;
  let ungraded = 0;
  for (const bet of bets) {
    if (bet.event_id == null) continue;
    const key = bet.event_id.toLowerCase();
    const known = UUID_RE.test(bet.event_id) && statusById.has(key);
    if (!known) {
      missing++;
      continue;
    }
    const open = bet.status === 'pending' || bet.status === 'accepted';
    if (open && statusById.get(key) === 'final') ungraded++;
  }
  return { referencing_missing_event: missing, ungraded_past_final: ungraded };
}

export function withTimeout<T>(promise: Promise<T>, ms: number, label: string): Promise<T> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(`${label} timed out`)), ms);
    promise.then(
      (value) => {
        clearTimeout(timer);
        resolve(value);
      },
      (err: unknown) => {
        clearTimeout(timer);
        reject(err);
      },
    );
  });
}

export function shortError(err: unknown, secret = ''): string {
  const raw = err instanceof Error ? err.message : 'query failed';
  let text = raw.replace(/\s+/g, ' ').trim();
  text = text.replace(/[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/gi, '[redacted]');
  if (secret.length > 0) text = text.split(secret).join('[redacted]');
  if (!text) text = 'query failed';
  return text.length > MAX_ERROR_LEN ? text.slice(0, MAX_ERROR_LEN) : text;
}

type OrNull<T> = { [K in keyof T]: T[K] | null };

type Section<T extends Record<string, unknown>> =
  | ({ ok: true } & T)
  | ({ ok: false; error: string } & OrNull<T>);

async function runSection<T extends Record<string, unknown>>(
  load: () => Promise<T>,
  blanks: OrNull<T>,
  secret: string,
): Promise<Section<T>> {
  try {
    const value = await load();
    return { ok: true, ...value };
  } catch (err) {
    return { ok: false, error: shortError(err, secret), ...blanks };
  }
}

function json(body: unknown, status: number): Response {
  return new Response(JSON.stringify(body), { status, headers: JSON_HEADERS });
}

function noStore(status: number, headers?: Record<string, string>): Response {
  return new Response(null, {
    status,
    headers: { 'Cache-Control': 'no-store', ...headers },
  });
}

export async function handleMonitorRequest(
  req: Request,
  deps: {
    secret: string;
    now?: () => Date;
    rateLimit: RateLimiter;
    queries: () => MonitorQueries | Promise<MonitorQueries>;
  },
): Promise<Response> {
  const provided = req.headers.get('x-monitor-token');
  if (!monitorTokenAccepted(deps.secret, provided)) {
    return noStore(404);
  }

  if (req.method !== 'GET') {
    return noStore(405, { Allow: 'GET' });
  }

  const now = deps.now ? deps.now() : new Date();
  if (!deps.rateLimit.allow(now.getTime())) {
    return json({ error: 'rate_limited' }, 429);
  }

  let queries: MonitorQueries;
  try {
    queries = await deps.queries();
  } catch (err) {
    const failure = err instanceof Error ? err : new Error('query client unavailable');
    queries = rejectedQueries(failure);
  }

  const secret = deps.secret;
  const nowIso = now.toISOString();

  const [db, auth, odds, games, ledger, picks, invites] = await Promise.all([
    runSection(async () => {
      const started = performance.now();
      await queries.dbPing();
      return { latency_ms: Math.round(performance.now() - started) };
    }, { latency_ms: null }, secret),

    runSection(async () => {
      await queries.authPing();
      return {};
    }, {}, secret),

    runSection(async () => {
      const [marketAt, eventAt, upcoming, withoutOdds] = await Promise.all([
        queries.latestMarketUpdate(),
        queries.latestEventOddsUpdate(),
        queries.countUpcomingEvents(nowIso),
        queries.countUpcomingWithoutOdds(nowIso),
      ]);
      return {
        latest_market_update: toIsoTimestamp(marketAt),
        latest_event_odds_update: toIsoTimestamp(eventAt),
        upcoming_events: upcoming,
        upcoming_events_without_odds: withoutOdds,
        minutes_since_last_odds_update: minutesSince(eventAt, now),
      };
    }, {
      latest_market_update: null,
      latest_event_odds_update: null,
      upcoming_events: null,
      upcoming_events_without_odds: null,
      minutes_since_last_odds_update: null,
    }, secret),

    runSection(async () => {
      const [pastStart, missingScores, duplicates] = await Promise.all([
        queries.countPastStartStillScheduled(staleScheduledCutoff(now)),
        queries.countFinalMissingScores(),
        queries.countDuplicateExternalIds(),
      ]);
      return {
        past_start_still_scheduled: pastStart,
        final_missing_scores: missingScores,
        duplicate_external_ids: duplicates,
      };
    }, {
      past_start_still_scheduled: null,
      final_missing_scores: null,
      duplicate_external_ids: null,
    }, secret),

    runSection(async () => queries.checkLedgerChains(), {
      chains_checked: null,
      chain_failures: null,
    }, secret),

    runSection(async () => queries.countPickHealth(), {
      referencing_missing_event: null,
      ungraded_past_final: null,
    }, secret),

    runSection(async () => {
      const expired = await queries.countExpiredBearerInvites(nowIso);
      return { expired_bearer_invites: expired };
    }, { expired_bearer_invites: null }, secret),
  ]);

  const ok = db.ok && auth.ok && odds.ok && games.ok && ledger.ok && picks.ok && invites.ok;

  return json({
    ok,
    generated_at: nowIso,
    version: RESPONSE_VERSION,
    db,
    auth,
    odds,
    games,
    ledger,
    picks,
    invites,
  }, 200);
}

function rejectedQueries(err: Error): MonitorQueries {
  const fail = (): Promise<never> => Promise.reject(err);
  return {
    dbPing: fail,
    authPing: fail,
    latestMarketUpdate: fail,
    latestEventOddsUpdate: fail,
    countUpcomingEvents: fail,
    countUpcomingWithoutOdds: fail,
    countPastStartStillScheduled: fail,
    countFinalMissingScores: fail,
    countDuplicateExternalIds: fail,
    checkLedgerChains: fail,
    countPickHealth: fail,
    countExpiredBearerInvites: fail,
  };
}
