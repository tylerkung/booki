/**
 * Fixed reads for monitor_health. Every filter is a constant. The service-role
 * client is the only caller, which is what validate_ledger_chain allows
 * (migration 068 grants it to service_role and revokes anon and authenticated).
 *
 * Counts come back as numbers. The one-row timestamp reads are the max
 * markets.updated_at and events.last_odds_update. Ledger pair ids are used
 * only to call the chain RPC and are not returned.
 */
import type { SupabaseClient } from 'https://esm.sh/@supabase/supabase-js@2';

import {
  QUERY_TIMEOUT_MS,
  countDuplicateGroups,
  ledgerChainIsValid,
  summarizePicks,
  withTimeout,
  type MonitorQueries,
} from './logic.ts';

const PAGE = 1000;
const MAX_SCAN_ROWS = 100_000;
const MAX_LEDGER_CHAINS = 2_000;
const CHAIN_CONCURRENCY = 4;
const IN_CHUNK = 200;
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

interface RowError {
  message: string;
}

interface Rows<T> {
  data: T[] | null;
  error: RowError | null;
  count?: number | null;
}

type Query = PromiseLike<Rows<Record<string, unknown>>> & {
  abortSignal: (signal: AbortSignal) => Query;
  eq: (column: string, value: unknown) => Query;
  neq: (column: string, value: unknown) => Query;
  gt: (column: string, value: unknown) => Query;
  lt: (column: string, value: unknown) => Query;
  is: (column: string, value: null) => Query;
  not: (column: string, operator: string, value: null) => Query;
  or: (filters: string) => Query;
  in: (column: string, values: string[]) => Query;
  order: (column: string, options: { ascending: boolean }) => Query;
  range: (from: number, to: number) => Query;
  limit: (count: number) => Query;
};

interface Db {
  from: (table: string) => {
    select: (columns: string, options?: { count?: 'exact'; head?: boolean }) => Query;
  };
  rpc: (
    fn: string,
    args: { p_bookie_id: string; p_player_id: string },
  ) => PromiseLike<{ data: unknown; error: RowError | null }>;
  auth: {
    admin: {
      listUsers: (params: { page: number; perPage: number }) => Promise<{ data: unknown; error: { message: string } | null }>;
    };
  };
}

async function timed<T>(label: string, run: (signal: AbortSignal) => PromiseLike<T>): Promise<T> {
  const signal = AbortSignal.timeout(QUERY_TIMEOUT_MS);
  return await withTimeout(Promise.resolve(run(signal)), QUERY_TIMEOUT_MS + 250, label);
}

function unwrap<T>(label: string, result: Rows<T>): T[] {
  if (result.error) throw new Error(result.error.message);
  return result.data ?? [];
}

async function countExact(label: string, build: (signal: AbortSignal) => Query): Promise<number> {
  const result = await timed(label, (signal) => build(signal));
  if (result.error) throw new Error(result.error.message);
  if (result.count == null || !Number.isFinite(result.count)) {
    throw new Error(`${label} count missing`);
  }
  return result.count;
}

async function pageAll<T>(label: string, build: (from: number, to: number, signal: AbortSignal) => Query): Promise<T[]> {
  const out: T[] = [];
  let from = 0;
  while (out.length <= MAX_SCAN_ROWS) {
    const result = await timed(label, (signal) => build(from, from + PAGE - 1, signal));
    const batch = unwrap<T>(label, result as Rows<T>);
    out.push(...batch);
    if (batch.length < PAGE) return out;
    from += PAGE;
    if (out.length > MAX_SCAN_ROWS) break;
  }
  throw new Error(`${label} exceeded scan cap`);
}

function upcoming(query: Query, nowIso: string): Query {
  return query
    .eq('status', 'scheduled')
    .neq('away_team', 'Outright')
    .gt('start_time', nowIso);
}

export function createMonitorQueries(client: SupabaseClient): MonitorQueries {
  const db = client as unknown as Db;

  return {
    async dbPing() {
      const result = await timed('db', (signal) =>
        db.from('events').select('id').limit(1).abortSignal(signal));
      if (result.error) throw new Error(result.error.message);
    },

    async authPing() {
      // One row is enough to prove GoTrue answered. The user payload is
      // discarded here; the section reports only ok / error.
      const result = await timed('auth', () =>
        db.auth.admin.listUsers({ page: 1, perPage: 1 }));
      if (result.error) throw new Error('auth unreachable');
    },

    async latestMarketUpdate() {
      const result = await timed('latest market update', (signal) =>
        db.from('markets')
          .select('updated_at')
          .not('updated_at', 'is', null)
          .order('updated_at', { ascending: false })
          .limit(1)
          .abortSignal(signal));
      const rows = unwrap<{ updated_at: string | null }>(
        'latest market update',
        result as Rows<{ updated_at: string | null }>,
      );
      return rows[0]?.updated_at ?? null;
    },

    async latestEventOddsUpdate() {
      const result = await timed('latest event odds update', (signal) =>
        db.from('events')
          .select('last_odds_update')
          .not('last_odds_update', 'is', null)
          .order('last_odds_update', { ascending: false })
          .limit(1)
          .abortSignal(signal));
      const rows = unwrap<{ last_odds_update: string | null }>(
        'latest event odds update',
        result as Rows<{ last_odds_update: string | null }>,
      );
      return rows[0]?.last_odds_update ?? null;
    },

    countUpcomingEvents(nowIso: string) {
      return countExact('upcoming events', (signal) =>
        upcoming(
          db.from('events').select('id', { count: 'exact', head: true }),
          nowIso,
        ).abortSignal(signal));
    },

    countUpcomingWithoutOdds(nowIso: string) {
      return countExact('upcoming events without odds', (signal) =>
        upcoming(
          db.from('events').select('id', { count: 'exact', head: true }),
          nowIso,
        )
          .not('no_odds_since', 'is', null)
          .abortSignal(signal));
    },

    countPastStartStillScheduled(cutoffIso: string) {
      return countExact('past start still scheduled', (signal) =>
        db.from('events')
          .select('id', { count: 'exact', head: true })
          .eq('status', 'scheduled')
          .neq('away_team', 'Outright')
          .lt('start_time', cutoffIso)
          .abortSignal(signal));
    },

    countFinalMissingScores() {
      return countExact('final missing scores', (signal) =>
        db.from('events')
          .select('id', { count: 'exact', head: true })
          .eq('status', 'final')
          .neq('away_team', 'Outright')
          .or('home_score.is.null,away_score.is.null')
          .abortSignal(signal));
    },

    async countDuplicateExternalIds() {
      const rows = await pageAll<{ external_id: string }>(
        'duplicate external ids',
        (from, to, signal) =>
          db.from('events')
            .select('external_id')
            .not('external_id', 'is', null)
            .order('external_id', { ascending: true })
            .order('id', { ascending: true })
            .range(from, to)
            .abortSignal(signal),
      );
      return countDuplicateGroups(rows.map((row) => row.external_id).filter((id) => id != null));
    },

    async checkLedgerChains() {
      const rows = await pageAll<{ bookie_id: string; player_id: string }>(
        'ledger pairs',
        (from, to, signal) =>
          db.from('ledger_entries')
            .select('bookie_id, player_id')
            .order('id', { ascending: true })
            .range(from, to)
            .abortSignal(signal),
      );

      const pairs: Array<{ bookie_id: string; player_id: string }> = [];
      const seen = new Set<string>();
      for (const row of rows) {
        if (!row.bookie_id || !row.player_id) throw new Error('ledger pair incomplete');
        const bookieId = row.bookie_id.toLowerCase();
        const playerId = row.player_id.toLowerCase();
        const key = `${bookieId}:${playerId}`;
        if (seen.has(key)) continue;
        seen.add(key);
        pairs.push({ bookie_id: bookieId, player_id: playerId });
      }
      if (pairs.length > MAX_LEDGER_CHAINS) throw new Error('ledger chain scan exceeded cap');

      let failures = 0;
      let cursor = 0;
      const worker = async () => {
        while (cursor < pairs.length) {
          const pair = pairs[cursor];
          cursor++;
          if (!pair) throw new Error('ledger pair missing');
          const result = await timed('ledger chain', () =>
            db.rpc('validate_ledger_chain', {
              p_bookie_id: pair.bookie_id,
              p_player_id: pair.player_id,
            }));
          if (result.error) throw new Error(result.error.message);
          if (!ledgerChainIsValid(result.data)) failures++;
        }
      };
      const workers = Math.min(CHAIN_CONCURRENCY, Math.max(pairs.length, 1));
      await Promise.all(Array.from({ length: pairs.length === 0 ? 0 : workers }, () => worker()));
      return { chains_checked: pairs.length, chain_failures: failures };
    },

    async countPickHealth() {
      const bets = await pageAll<{ event_id: string | null; status: string }>(
        'picks',
        (from, to, signal) =>
          db.from('bets')
            .select('event_id, status')
            .not('event_id', 'is', null)
            .order('id', { ascending: true })
            .range(from, to)
            .abortSignal(signal),
      );

      const ids = Array.from(new Set(
        bets
          .map((bet) => bet.event_id)
          .filter((id): id is string => !!id && UUID_RE.test(id))
          .map((id) => id.toLowerCase()),
      ));

      const events: Array<{ id: string; status: string }> = [];
      for (let i = 0; i < ids.length; i += IN_CHUNK) {
        const chunk = ids.slice(i, i + IN_CHUNK);
        const chunkRows = await pageAll<{ id: string; status: string }>(
          'pick events',
          (from, to, signal) =>
            db.from('events')
              .select('id, status')
              .in('id', chunk)
              .order('id', { ascending: true })
              .range(from, to)
              .abortSignal(signal),
        );
        events.push(...chunkRows);
      }

      return summarizePicks(bets, events);
    },

    countExpiredBearerInvites(nowIso: string) {
      return countExact('expired bearer invites', (signal) =>
        db.from('invites')
          .select('id', { count: 'exact', head: true })
          .is('email', null)
          .is('claimed_at', null)
          .lt('expires_at', nowIso)
          .abortSignal(signal));
    },
  };
}
