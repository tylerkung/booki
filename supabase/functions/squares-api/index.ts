/**
 * Super Bowl Squares API. Isolated from core Booki tables.
 *
 * Deploy (after migration 073 is applied):
 *   supabase functions deploy squares-api --no-verify-jwt --project-ref vstfauqufwpdytmvjyfz
 *
 * JWT is verified in this function via auth.getUser. Guest mutations use
 * guest_token. The gateway JWT check stays off, matching the other functions.
 */
import { createServiceClient } from '../_shared/supabase.ts';
import {
  PROP_IDS,
  boardEtag,
  boardDims,
  fisherYatesDigits,
  isPropId,
  normalizeBoardSize,
  normalizeInitials,
  normalizeUnsoldRule,
  randomBoardCode,
  sanitizeName,
  validatePicks,
} from '../_shared/squares_logic.ts';

const corsHeaders: Record<string, string> = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers':
    'authorization, x-client-info, apikey, content-type, if-none-match, x-guest-token',
  'Access-Control-Allow-Methods': 'POST, GET, OPTIONS',
  'Access-Control-Expose-Headers': 'ETag, Cache-Control',
};

const ESPN_SCOREBOARD =
  'https://site.api.espn.com/apis/site/v2/sports/football/nfl/scoreboard';
const CACHE_TTL_MS = 30_000;
const SLUG_RE = /^[a-z0-9][a-z0-9-]{2,62}$/;

type Json = Record<string, unknown>;

interface BoardRow {
  id: string;
  slug: string;
  host_user_id: string;
  host_display_name: string;
  title: string;
  team_top: string;
  team_left: string;
  group_note: string | null;
  max_squares_per_guest: number | null;
  include_party_props: boolean;
  board_size: number;
  reverse_enabled: boolean;
  unsold_rule: string;
  status: string;
  top_digits: number[] | null;
  left_digits: number[] | null;
  locked_at: string | null;
  props_locked_at: string | null;
  scores: Json;
  prop_results: Json;
  prop_manual_overrides: Json;
  version: number;
  created_at: string;
  updated_at: string;
}

interface CellRow {
  board_id: string;
  row_idx: number;
  col_idx: number;
  guest_token: string | null;
  guest_name: string | null;
  guest_initials: string | null;
  claimed_at: string | null;
}

function jsonResponse(body: unknown, status = 200, extra: Record<string, string> = {}): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...corsHeaders, 'Content-Type': 'application/json', ...extra },
  });
}

function emptyResponse(status: number, extra: Record<string, string> = {}): Response {
  return new Response(null, { status, headers: { ...corsHeaders, ...extra } });
}

function bearerToken(req: Request): string | null {
  const header = req.headers.get('Authorization') || req.headers.get('authorization');
  if (!header) return null;
  const match = header.match(/^Bearer\s+(.+)$/i);
  return match ? match[1].trim() : null;
}

function guestTokenFrom(req: Request, body?: Json): string {
  const header = (req.headers.get('X-Guest-Token') || req.headers.get('x-guest-token') || '').trim();
  if (header) return header;
  if (body && typeof body.guest_token === 'string') return body.guest_token.trim();
  return '';
}

async function hostUserId(req: Request): Promise<string | null> {
  const token = bearerToken(req);
  if (!token) return null;
  const anon = Deno.env.get('SUPABASE_ANON_KEY');
  const url = Deno.env.get('SUPABASE_URL');
  if (!anon || !url) return null;
  // Anon key is sent as Bearer on public GETs. That is not a user session.
  if (token === anon) return null;
  try {
    const { createClient } = await import('https://esm.sh/@supabase/supabase-js@2');
    const client = createClient(url, anon, {
      global: { headers: { Authorization: `Bearer ${token}` } },
      auth: { autoRefreshToken: false, persistSession: false },
    });
    const { data: { user }, error } = await client.auth.getUser(token);
    if (error || !user) return null;
    return user.id;
  } catch {
    return null;
  }
}

function routeOf(req: Request): { path: string; parts: string[] } {
  const url = new URL(req.url);
  let path = url.pathname;
  const marker = '/squares-api';
  const idx = path.indexOf(marker);
  if (idx >= 0) path = path.slice(idx + marker.length);
  if (!path.startsWith('/')) path = '/' + path;
  if (path.length > 1 && path.endsWith('/')) path = path.slice(0, -1);
  const parts = path.split('/').filter(Boolean);
  return { path, parts };
}

function publicBoard(board: BoardRow, isHost: boolean): Json {
  return {
    id: board.id,
    slug: board.slug,
    host_display_name: board.host_display_name,
    title: board.title,
    team_top: board.team_top,
    team_left: board.team_left,
    group_note: board.group_note,
    max_squares_per_guest: board.max_squares_per_guest,
    include_party_props: board.include_party_props,
    board_size: normalizeBoardSize(board.board_size),
    reverse_enabled: Boolean(board.reverse_enabled),
    unsold_rule: normalizeUnsoldRule(board.unsold_rule),
    status: board.status,
    top_digits: board.top_digits,
    left_digits: board.left_digits,
    locked_at: board.locked_at,
    props_locked_at: board.props_locked_at,
    scores: board.scores ?? {},
    prop_results: board.prop_results ?? {},
    prop_manual_overrides: isHost ? (board.prop_manual_overrides ?? {}) : undefined,
    version: Number(board.version),
    created_at: board.created_at,
    updated_at: board.updated_at,
    is_host: isHost,
  };
}

function publicCell(cell: CellRow, guestToken: string): Json {
  return {
    row_idx: cell.row_idx,
    col_idx: cell.col_idx,
    guest_name: cell.guest_name,
    guest_initials: cell.guest_initials,
    claimed: Boolean(cell.guest_token),
    mine: Boolean(guestToken && cell.guest_token === guestToken),
    claimed_at: cell.claimed_at,
  };
}

async function loadBoardBySlug(slug: string): Promise<BoardRow | null> {
  const supabase = createServiceClient();
  const { data, error } = await supabase
    .from('squares_boards')
    .select('*')
    .eq('slug', slug)
    .maybeSingle();
  if (error) throw error;
  return (data as BoardRow | null) ?? null;
}

async function bump(boardId: string): Promise<number> {
  const supabase = createServiceClient();
  const { data, error } = await supabase.rpc('squares_bump_version', { p_board_id: boardId });
  if (error) throw error;
  return Number(data);
}

async function handleGetBoard(req: Request): Promise<Response> {
  const url = new URL(req.url);
  const slug = (url.searchParams.get('slug') || '').trim().toLowerCase();
  if (!SLUG_RE.test(slug)) return jsonResponse({ error: 'invalid_slug' }, 400);

  const board = await loadBoardBySlug(slug);
  if (!board) return jsonResponse({ error: 'not_found' }, 404);

  const guestToken = guestTokenFrom(req);
  const hostId = await hostUserId(req);
  const isHost = Boolean(hostId && hostId === board.host_user_id);
  const personalized = Boolean(guestToken) || isHost;
  const scope = isHost ? `host:${hostId}` : guestToken ? `guest:${guestToken}` : 'public';
  const etag = boardEtag(Number(board.version), board.props_locked_at, scope);
  const inm = req.headers.get('If-None-Match') || req.headers.get('if-none-match');
  const cacheHeaders: Record<string, string> = { ETag: etag };
  if (!personalized) {
    cacheHeaders['Cache-Control'] = 'public, max-age=2, stale-while-revalidate=3';
  } else {
    cacheHeaders['Cache-Control'] = 'private, max-age=0';
  }
  if (inm && inm === etag) return emptyResponse(304, cacheHeaders);

  const supabase = createServiceClient();
  const { data: cells, error: cellError } = await supabase
    .from('squares_cells')
    .select('board_id, row_idx, col_idx, guest_token, guest_name, guest_initials, claimed_at')
    .eq('board_id', board.id)
    .order('row_idx')
    .order('col_idx');
  if (cellError) throw cellError;

  const payload: Json = {
    board: publicBoard(board, isHost),
    cells: ((cells ?? []) as CellRow[]).map((cell) => publicCell(cell, guestToken)),
  };

  if (board.include_party_props) {
    const { data: entries, error: propError } = await supabase
      .from('squares_prop_entries')
      .select('guest_token, guest_name, picks, tiebreaker_total, submitted_at, updated_at')
      .eq('board_id', board.id);
    if (propError) throw propError;
    const list = entries ?? [];
    payload.prop_entries_count = list.length;
    if (board.props_locked_at) {
      payload.prop_entries = list.map((entry) => ({
        guest_token: entry.guest_token,
        guest_name: entry.guest_name,
        picks: entry.picks,
        tiebreaker_total: entry.tiebreaker_total,
        submitted_at: entry.submitted_at,
        mine: Boolean(guestToken && entry.guest_token === guestToken),
      }));
    } else if (guestToken) {
      const mine = list.find((entry) => entry.guest_token === guestToken);
      payload.prop_entry = mine
        ? {
          guest_name: mine.guest_name,
          picks: mine.picks,
          tiebreaker_total: mine.tiebreaker_total,
          submitted_at: mine.submitted_at,
          updated_at: mine.updated_at,
        }
        : null;
    }
  }

  return jsonResponse(payload, 200, cacheHeaders);
}

async function handleMyBoards(req: Request): Promise<Response> {
  const hostId = await hostUserId(req);
  if (!hostId) return jsonResponse({ error: 'unauthorized' }, 401);
  const supabase = createServiceClient();
  const { data, error } = await supabase
    .from('squares_boards')
    .select('id, slug, title, status, host_display_name, created_at, locked_at, include_party_props, board_size')
    .eq('host_user_id', hostId)
    .order('created_at', { ascending: false });
  if (error) throw error;

  const boards = [];
  for (const row of data ?? []) {
    const { count } = await supabase
      .from('squares_cells')
      .select('row_idx', { count: 'exact', head: true })
      .eq('board_id', row.id)
      .not('guest_token', 'is', null);
    boards.push({ ...row, board_size: normalizeBoardSize(row.board_size), claimed_count: count ?? 0 });
  }
  return jsonResponse({ boards });
}

async function handleCreateBoard(req: Request, body: Json): Promise<Response> {
  const hostId = await hostUserId(req);
  if (!hostId) return jsonResponse({ error: 'unauthorized' }, 401);

  const title = sanitizeName(body.title) || 'Super Bowl LXI Party';
  const hostDisplay = sanitizeName(body.host_display_name) || 'Host';
  const teamTop = sanitizeName(body.team_top) || 'AFC Champ';
  const teamLeft = sanitizeName(body.team_left) || 'NFC Champ';
  const groupNote = typeof body.group_note === 'string' ? body.group_note.trim().slice(0, 140) : null;
  let maxSquares: number | null = null;
  if (body.max_squares_per_guest != null && body.max_squares_per_guest !== '') {
    const n = Number(body.max_squares_per_guest);
    if (!Number.isInteger(n) || n < 1 || n > 100) {
      return jsonResponse({ error: 'invalid_max_squares' }, 400);
    }
    maxSquares = n;
  }
  const includeProps = body.include_party_props !== false;
  const boardSize = normalizeBoardSize(body.board_size);
  const reverseEnabled = body.reverse_enabled === true;
  const unsoldRule = normalizeUnsoldRule(body.unsold_rule);
  if (maxSquares != null && maxSquares > boardSize) {
    return jsonResponse({ error: 'invalid_max_squares' }, 400);
  }

  const supabase = createServiceClient();
  let slug = '';
  for (let attempt = 0; attempt < 8; attempt++) {
    slug = randomBoardCode();
    const { data, error } = await supabase
      .from('squares_boards')
      .insert({
        slug,
        host_user_id: hostId,
        host_display_name: hostDisplay,
        title,
        team_top: teamTop,
        team_left: teamLeft,
        group_note: groupNote || null,
        max_squares_per_guest: maxSquares,
        include_party_props: includeProps,
        board_size: boardSize,
        reverse_enabled: reverseEnabled,
        unsold_rule: unsoldRule,
        status: 'open',
      })
      .select('*')
      .single();
    if (error) {
      if (String(error.code) === '23505') continue;
      throw error;
    }
    const board = data as BoardRow;
    const dims = boardDims(boardSize);
    const cells = [];
    for (let r = 0; r < dims.rows; r++) {
      for (let c = 0; c < dims.cols; c++) {
        cells.push({ board_id: board.id, row_idx: r, col_idx: c });
      }
    }
    const { error: cellError } = await supabase.from('squares_cells').insert(cells);
    if (cellError) throw cellError;
    return jsonResponse({ board: publicBoard(board, true), slug: board.slug }, 201);
  }
  return jsonResponse({ error: 'slug_exhausted' }, 500);
}

function rpcConflict(result: Json): Response | null {
  if (result.ok === true) return null;
  const error = String(result.error || 'error');
  if (error === 'conflict') {
    const taken = Array.isArray(result.taken) ? result.taken as Array<{ row?: number; col?: number }> : [];
    const row = Number(result.row);
    const col = Number(result.col);
    const labels = (taken.length ? taken : [{ row, col }]).map((item) => `R${Number(item.row) + 1}·C${Number(item.col) + 1}`);
    const message = labels.length > 1
      ? `${labels.join(', ')} were just claimed — board refreshed`
      : `${labels[0]} was just claimed — board refreshed`;
    return jsonResponse({
      error: 'conflict',
      row,
      col,
      taken: taken.length ? taken : [{ row, col }],
      message,
    }, 409);
  }
  if (error === 'max_squares') {
    return jsonResponse({ error: 'max_squares', message: 'Square limit reached for this guest.' }, 409);
  }
  if (error === 'not_found') return jsonResponse({ error }, 404);
  if (error === 'forbidden') return jsonResponse({ error }, 403);
  if (error === 'locked' || error === 'already_locked') return jsonResponse({ error }, 409);
  return jsonResponse({ error }, 400);
}

async function handleClaim(req: Request, slug: string, body: Json): Promise<Response> {
  const guestToken = guestTokenFrom(req, body);
  const guestName = sanitizeName(body.guest_name);
  const initials = normalizeInitials(String(body.guest_initials || ''));
  const cells = Array.isArray(body.cells) ? body.cells : [];
  if (!guestToken || guestToken.length < 8) return jsonResponse({ error: 'guest_token' }, 400);
  if (!guestName) return jsonResponse({ error: 'guest_name' }, 400);
  if (initials.length < 2) return jsonResponse({ error: 'guest_initials' }, 400);

  const supabase = createServiceClient();
  const { data, error } = await supabase.rpc('squares_claim_cells', {
    p_slug: slug,
    p_guest_token: guestToken,
    p_guest_name: guestName,
    p_guest_initials: initials,
    p_cells: cells,
  });
  if (error) throw error;
  const result = (data ?? {}) as Json;
  const mapped = rpcConflict(result);
  if (mapped) return mapped;
  return jsonResponse({ ok: true, version: result.version });
}

async function handleUnclaim(req: Request, slug: string, body: Json): Promise<Response> {
  const guestToken = guestTokenFrom(req, body);
  const row = Number(body.row);
  const col = Number(body.col);
  if (!guestToken) return jsonResponse({ error: 'guest_token' }, 400);
  const supabase = createServiceClient();
  const { data, error } = await supabase.rpc('squares_unclaim_cell', {
    p_slug: slug,
    p_guest_token: guestToken,
    p_row: row,
    p_col: col,
  });
  if (error) throw error;
  const mapped = rpcConflict((data ?? {}) as Json);
  if (mapped) return mapped;
  return jsonResponse({ ok: true, version: (data as Json).version });
}

async function requireHostBoard(req: Request, slug: string): Promise<{ hostId: string; board: BoardRow } | Response> {
  const hostId = await hostUserId(req);
  if (!hostId) return jsonResponse({ error: 'unauthorized' }, 401);
  const board = await loadBoardBySlug(slug);
  if (!board) return jsonResponse({ error: 'not_found' }, 404);
  if (board.host_user_id !== hostId) return jsonResponse({ error: 'forbidden' }, 403);
  return { hostId, board };
}

async function handleHostCell(req: Request, slug: string, body: Json): Promise<Response> {
  const gate = await requireHostBoard(req, slug);
  if (gate instanceof Response) return gate;
  if (gate.board.status !== 'open') return jsonResponse({ error: 'locked' }, 409);

  const row = Number(body.row);
  const col = Number(body.col);
  const dims = boardDims(gate.board.board_size);
  if (!Number.isInteger(row) || !Number.isInteger(col) || row < 0 || row >= dims.rows || col < 0 || col >= dims.cols) {
    return jsonResponse({ error: 'coords' }, 400);
  }

  const supabase = createServiceClient();
  const action = String(body.action || 'edit');
  if (action === 'clear') {
    const { error } = await supabase
      .from('squares_cells')
      .update({ guest_token: null, guest_name: null, guest_initials: null, claimed_at: null })
      .eq('board_id', gate.board.id)
      .eq('row_idx', row)
      .eq('col_idx', col);
    if (error) throw error;
  } else {
    const name = sanitizeName(body.guest_name);
    const initials = normalizeInitials(String(body.guest_initials || ''));
    if (!name || initials.length < 2) return jsonResponse({ error: 'guest_name' }, 400);
    const { data: existing, error: readError } = await supabase
      .from('squares_cells')
      .select('guest_token')
      .eq('board_id', gate.board.id)
      .eq('row_idx', row)
      .eq('col_idx', col)
      .maybeSingle();
    if (readError) throw readError;
    const token = existing?.guest_token || `host-edit-${crypto.randomUUID()}`;
    const { error } = await supabase
      .from('squares_cells')
      .update({
        guest_token: token,
        guest_name: name,
        guest_initials: initials,
        claimed_at: new Date().toISOString(),
      })
      .eq('board_id', gate.board.id)
      .eq('row_idx', row)
      .eq('col_idx', col);
    if (error) throw error;
  }
  const version = await bump(gate.board.id);
  return jsonResponse({ ok: true, version });
}

async function handleHostLock(req: Request, slug: string, body: Json): Promise<Response> {
  const gate = await requireHostBoard(req, slug);
  if (gate instanceof Response) return gate;
  const randomize = body.randomize === true;
  const top = randomize ? fisherYatesDigits() : null;
  const left = randomize ? fisherYatesDigits() : null;
  const supabase = createServiceClient();
  const { data, error } = await supabase.rpc('squares_lock_board', {
    p_slug: slug,
    p_host_user_id: gate.hostId,
    p_randomize: randomize,
    p_top_digits: top,
    p_left_digits: left,
  });
  if (error) throw error;
  const mapped = rpcConflict((data ?? {}) as Json);
  if (mapped) return mapped;
  return jsonResponse({ ok: true, version: (data as Json).version, top_digits: top, left_digits: left });
}

async function handleHostSettings(req: Request, slug: string, body: Json): Promise<Response> {
  const gate = await requireHostBoard(req, slug);
  if (gate instanceof Response) return gate;

  const patch: Json = {};
  if (body.reverse_enabled != null) patch.reverse_enabled = body.reverse_enabled === true;
  if (body.unsold_rule != null) patch.unsold_rule = normalizeUnsoldRule(body.unsold_rule);

  if (body.board_size != null && normalizeBoardSize(body.board_size) !== normalizeBoardSize(gate.board.board_size)) {
    return jsonResponse({ error: 'board_size_locked' }, 409);
  }

  if (gate.board.status !== 'open' && (body.reverse_enabled != null || body.unsold_rule != null)) {
    return jsonResponse({ error: 'locked', message: 'Payout rules stay as set when the board locked.' }, 409);
  }

  if (!Object.keys(patch).length) return jsonResponse({ error: 'empty' }, 400);

  const supabase = createServiceClient();
  const { data, error } = await supabase
    .from('squares_boards')
    .update({ ...patch, updated_at: new Date().toISOString() })
    .eq('id', gate.board.id)
    .select('*')
    .single();
  if (error) throw error;
  await supabase.rpc('squares_bump_version', { p_board_id: gate.board.id });
  return jsonResponse({ ok: true, board: publicBoard(data as BoardRow, true) });
}

function parseScorePair(value: unknown): { top: number; left: number } | null {
  if (!value || typeof value !== 'object') return null;
  const row = value as Json;
  const top = Number(row.top);
  const left = Number(row.left);
  if (!Number.isFinite(top) || !Number.isFinite(left) || top < 0 || left < 0) return null;
  return { top: Math.trunc(top), left: Math.trunc(left) };
}

async function handleHostScores(req: Request, slug: string, body: Json): Promise<Response> {
  const gate = await requireHostBoard(req, slug);
  if (gate instanceof Response) return gate;
  const incoming = (body.scores && typeof body.scores === 'object') ? body.scores as Json : body;
  const scores: Json = { ...(gate.board.scores || {}) };
  for (const key of ['q1', 'half', 'q3', 'final']) {
    if (incoming[key] === null) {
      delete scores[key];
      continue;
    }
    if (incoming[key] !== undefined) {
      const pair = parseScorePair(incoming[key]);
      if (!pair) return jsonResponse({ error: 'invalid_score', quarter: key }, 400);
      scores[key] = pair;
    }
  }
  const status = scores.final ? 'final' : (gate.board.status === 'open' ? 'open' : 'locked');
  const supabase = createServiceClient();
  const { error } = await supabase
    .from('squares_boards')
    .update({ scores, status, updated_at: new Date().toISOString() })
    .eq('id', gate.board.id);
  if (error) throw error;
  const version = await bump(gate.board.id);
  return jsonResponse({ ok: true, version, scores, status });
}

function espnQuarterScores(competition: Json, teamTop: string, teamLeft: string): Json {
  const competitors = Array.isArray(competition.competitors) ? competition.competitors as Json[] : [];
  const named = competitors.map((comp) => {
    const team = (comp.team && typeof comp.team === 'object') ? comp.team as Json : {};
    const names = [team.displayName, team.shortDisplayName, team.name, team.abbreviation, team.location]
      .filter((v) => typeof v === 'string')
      .map((v) => String(v).toLowerCase());
    const lines = Array.isArray(comp.linescores) ? comp.linescores as Json[] : [];
    const periods = lines.map((line) => Number(line.value)).filter((n) => Number.isFinite(n));
    return {
      homeAway: String(comp.homeAway || ''),
      names,
      score: Number(comp.score),
      periods,
    };
  });

  const match = (label: string) => {
    const needle = label.trim().toLowerCase();
    return named.find((row) => row.names.some((name) => name.includes(needle) || needle.includes(name)));
  };

  let top = match(teamTop);
  let left = match(teamLeft);
  if (!top || !left) {
    top = named.find((row) => row.homeAway === 'away') || named[0];
    left = named.find((row) => row.homeAway === 'home') || named[1];
  }
  if (!top || !left) return {};

  const cum = (periods: number[], through: number) => {
    if (periods.length < through) return null;
    return periods.slice(0, through).reduce((sum, n) => sum + n, 0);
  };

  const scores: Json = {};
  const q1Top = cum(top.periods, 1);
  const q1Left = cum(left.periods, 1);
  if (q1Top != null && q1Left != null) scores.q1 = { top: q1Top, left: q1Left };
  const halfTop = cum(top.periods, 2);
  const halfLeft = cum(left.periods, 2);
  if (halfTop != null && halfLeft != null) scores.half = { top: halfTop, left: halfLeft };
  const q3Top = cum(top.periods, 3);
  const q3Left = cum(left.periods, 3);
  if (q3Top != null && q3Left != null) scores.q3 = { top: q3Top, left: q3Left };
  if (Number.isFinite(top.score) && Number.isFinite(left.score) && (top.periods.length >= 4 || competition.status)) {
    scores.final = { top: top.score, left: left.score };
  }
  return scores;
}

async function refreshLiveScoreCache(): Promise<Json> {
  const supabase = createServiceClient();
  const { data: cached } = await supabase
    .from('squares_live_score_cache')
    .select('*')
    .eq('id', 'super-bowl-lxi')
    .maybeSingle();
  const fetchedAt = cached?.fetched_at ? Date.parse(cached.fetched_at) : 0;
  if (cached && Number.isFinite(fetchedAt) && Date.now() - fetchedAt < CACHE_TTL_MS) {
    return {
      cached: true,
      espn_event_id: cached.espn_event_id,
      payload: cached.payload ?? {},
      fetched_at: cached.fetched_at,
    };
  }

  const res = await fetch(ESPN_SCOREBOARD);
  if (!res.ok) {
    return {
      cached: Boolean(cached),
      espn_event_id: cached?.espn_event_id ?? null,
      payload: cached?.payload ?? {},
      fetched_at: cached?.fetched_at ?? null,
      error: 'espn_unreachable',
    };
  }
  const json = await res.json() as Json;
  const events = Array.isArray(json.events) ? json.events as Json[] : [];
  const superBowl = events.find((event) => {
    const name = `${event.name ?? ''} ${event.shortName ?? ''}`.toLowerCase();
    const notes = JSON.stringify(event.competitions ?? '').toLowerCase();
    return name.includes('super bowl') || notes.includes('super bowl');
  }) ?? events[0] ?? null;

  const payload = superBowl ?? {};
  const espnId = superBowl && typeof superBowl.id === 'string' ? superBowl.id : null;
  const now = new Date().toISOString();
  await supabase.from('squares_live_score_cache').upsert({
    id: 'super-bowl-lxi',
    espn_event_id: espnId,
    payload,
    fetched_at: now,
  });
  return { cached: false, espn_event_id: espnId, payload, fetched_at: now };
}

async function handleSyncScore(req: Request, slug: string): Promise<Response> {
  const gate = await requireHostBoard(req, slug);
  if (gate instanceof Response) return gate;
  const cache = await refreshLiveScoreCache();
  const payload = (cache.payload && typeof cache.payload === 'object') ? cache.payload as Json : {};
  const competitions = Array.isArray(payload.competitions) ? payload.competitions as Json[] : [];
  const competition = competitions[0] ?? {};
  const scores = espnQuarterScores(competition, gate.board.team_top, gate.board.team_left);
  return jsonResponse({
    ok: true,
    cache,
    suggested_scores: scores,
    event_name: payload.name ?? payload.shortName ?? null,
  });
}

async function handleUpdateGuestIdentity(req: Request, slug: string, body: Json): Promise<Response> {
  const board = await loadBoardBySlug(slug);
  if (!board) return jsonResponse({ error: 'not_found' }, 404);

  const guestToken = guestTokenFrom(req, body);
  const guestName = sanitizeName(body.guest_name);
  const initials = normalizeInitials(String(body.guest_initials || ''));
  if (!guestToken || guestToken.length < 8) return jsonResponse({ error: 'guest_token' }, 400);
  if (!guestName) return jsonResponse({ error: 'guest_name' }, 400);
  if (initials.length < 2) return jsonResponse({ error: 'guest_initials' }, 400);

  const supabase = createServiceClient();
  const { data, error } = await supabase.rpc('squares_update_guest_identity', {
    p_slug: slug,
    p_guest_token: guestToken,
    p_guest_name: guestName,
    p_guest_initials: initials,
  });
  if (error) throw error;
  const result = (data ?? {}) as Json;
  if (result.error === 'not_found') return jsonResponse({ error: 'not_found' }, 404);
  if (result.error) return jsonResponse({ error: result.error }, 400);
  return jsonResponse({
    ok: true,
    version: result.version,
    cells_updated: result.cells_updated ?? 0,
    props_updated: result.props_updated ?? 0,
  });
}

async function handlePropsSubmit(req: Request, slug: string, body: Json): Promise<Response> {
  const board = await loadBoardBySlug(slug);
  if (!board) return jsonResponse({ error: 'not_found' }, 404);
  if (!board.include_party_props) return jsonResponse({ error: 'props_disabled' }, 400);
  if (board.props_locked_at) return jsonResponse({ error: 'props_locked' }, 409);

  const guestToken = guestTokenFrom(req, body);
  const guestName = sanitizeName(body.guest_name);
  if (!guestToken || guestToken.length < 8) return jsonResponse({ error: 'guest_token' }, 400);
  if (!guestName) return jsonResponse({ error: 'guest_name' }, 400);

  const checked = validatePicks(body.picks);
  if (!checked.ok) return jsonResponse({ error: checked.error }, 400);

  let tiebreaker: number | null = null;
  const combinedPick = checked.picks.exact_combined_final;
  const rawTie = combinedPick != null && combinedPick !== '' ? combinedPick : body.tiebreaker_total;
  if (rawTie != null && rawTie !== '') {
    const n = Number(rawTie);
    if (!Number.isInteger(n) || n < 0 || n > 200) return jsonResponse({ error: 'tiebreaker' }, 400);
    tiebreaker = n;
  }

  const supabase = createServiceClient();
  const now = new Date().toISOString();
  const { error } = await supabase.from('squares_prop_entries').upsert({
    board_id: board.id,
    guest_token: guestToken,
    guest_name: guestName,
    picks: checked.picks,
    tiebreaker_total: tiebreaker,
    updated_at: now,
  }, { onConflict: 'board_id,guest_token' });
  if (error) throw error;
  const version = await bump(board.id);
  return jsonResponse({ ok: true, version });
}

async function handlePropsLock(req: Request, slug: string): Promise<Response> {
  const gate = await requireHostBoard(req, slug);
  if (gate instanceof Response) return gate;
  if (gate.board.props_locked_at) return jsonResponse({ ok: true, already: true });
  const supabase = createServiceClient();
  const { error } = await supabase
    .from('squares_boards')
    .update({ props_locked_at: new Date().toISOString() })
    .eq('id', gate.board.id);
  if (error) throw error;
  const version = await bump(gate.board.id);
  return jsonResponse({ ok: true, version });
}

async function handlePropsGrade(req: Request, slug: string, body: Json): Promise<Response> {
  const gate = await requireHostBoard(req, slug);
  if (gate instanceof Response) return gate;
  const propId = String(body.prop_id || '');
  if (!isPropId(propId)) return jsonResponse({ error: 'prop_id' }, 400);

  const results = { ...(gate.board.prop_results || {}) };
  const overrides = { ...(gate.board.prop_manual_overrides || {}) };
  if (body.award_guest_token) {
    const token = String(body.award_guest_token);
    const awards = { ...((results.bold_halftime_awards as Record<string, boolean>) || {}) };
    if (body.awarded === false) delete awards[token];
    else awards[token] = true;
    results.bold_halftime_awards = awards;
    results.bold_halftime_call = results.bold_halftime_call || 'graded';
    overrides.bold_halftime_call = 'graded';
  } else if (body.clear === true || body.value == null || body.value === '') {
    delete results[propId];
    delete overrides[propId];
    if (propId === 'bold_halftime_call') delete results.bold_halftime_awards;
  } else {
    const checked = validatePicks({ [propId]: body.value });
    if (!checked.ok) return jsonResponse({ error: checked.error }, 400);
    results[propId] = String(checked.picks[propId] || body.value);
    overrides[propId] = results[propId];
  }

  const supabase = createServiceClient();
  const patch: Json = {
    prop_results: results,
    prop_manual_overrides: overrides,
  };
  if (!gate.board.props_locked_at) patch.props_locked_at = new Date().toISOString();
  const { error } = await supabase.from('squares_boards').update(patch).eq('id', gate.board.id);
  if (error) throw error;
  const version = await bump(gate.board.id);
  return jsonResponse({ ok: true, version, prop_results: results, prop_manual_overrides: overrides });
}

async function handlePropsSyncOfficial(req: Request, slug: string): Promise<Response> {
  const gate = await requireHostBoard(req, slug);
  if (gate instanceof Response) return gate;
  const supabase = createServiceClient();
  const { data, error } = await supabase
    .from('squares_official_prop_results')
    .select('results')
    .eq('id', 'super-bowl-lxi')
    .maybeSingle();
  if (error) throw error;
  const official = (data?.results && typeof data.results === 'object') ? data.results as Json : {};
  const overrides = (gate.board.prop_manual_overrides || {}) as Json;
  const merged = { ...(gate.board.prop_results || {}) };
  for (const id of PROP_IDS) {
    if (overrides[id] != null && overrides[id] !== '') continue;
    if (official[id] != null && official[id] !== '') merged[id] = official[id];
  }
  const patch: Json = { prop_results: merged };
  if (!gate.board.props_locked_at) patch.props_locked_at = new Date().toISOString();
  const { error: updateError } = await supabase.from('squares_boards').update(patch).eq('id', gate.board.id);
  if (updateError) throw updateError;
  const version = await bump(gate.board.id);
  return jsonResponse({ ok: true, version, prop_results: merged });
}

async function readBody(req: Request): Promise<Json> {
  if (req.method === 'GET' || req.method === 'OPTIONS') return {};
  try {
    const text = await req.text();
    if (!text) return {};
    const parsed = JSON.parse(text);
    return parsed && typeof parsed === 'object' ? parsed as Json : {};
  } catch {
    return {};
  }
}

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return emptyResponse(204);

  try {
    const { parts } = routeOf(req);
    const body = await readBody(req);

    if (req.method === 'GET' && (parts[0] === 'board' || parts.length === 0)) {
      return await handleGetBoard(req);
    }
    if (req.method === 'GET' && parts[0] === 'my-boards') {
      return await handleMyBoards(req);
    }
    if (req.method === 'POST' && parts[0] === 'boards' && parts.length === 1) {
      return await handleCreateBoard(req, body);
    }
    if (parts[0] === 'boards' && parts[1]) {
      const slug = parts[1].toLowerCase();
      if (!SLUG_RE.test(slug)) return jsonResponse({ error: 'invalid_slug' }, 400);
      if (req.method === 'POST' && parts[2] === 'claim') return await handleClaim(req, slug, body);
      if (req.method === 'POST' && parts[2] === 'unclaim') return await handleUnclaim(req, slug, body);
      if (req.method === 'POST' && parts[2] === 'host' && parts[3] === 'cell') {
        return await handleHostCell(req, slug, body);
      }
      if (req.method === 'POST' && parts[2] === 'host' && parts[3] === 'lock') {
        return await handleHostLock(req, slug, body);
      }
      if (req.method === 'POST' && parts[2] === 'host' && parts[3] === 'settings') {
        return await handleHostSettings(req, slug, body);
      }
      if (req.method === 'POST' && parts[2] === 'host' && parts[3] === 'scores') {
        return await handleHostScores(req, slug, body);
      }
      if (req.method === 'POST' && parts[2] === 'host' && parts[3] === 'sync-score') {
        return await handleSyncScore(req, slug);
      }
      if (req.method === 'POST' && parts[2] === 'guest-identity') {
        return await handleUpdateGuestIdentity(req, slug, body);
      }
      if (req.method === 'POST' && parts[2] === 'props' && parts[3] === 'submit') {
        return await handlePropsSubmit(req, slug, body);
      }
      if (req.method === 'POST' && parts[2] === 'host' && parts[3] === 'props' && parts[4] === 'lock') {
        return await handlePropsLock(req, slug);
      }
      if (req.method === 'POST' && parts[2] === 'host' && parts[3] === 'props' && parts[4] === 'grade') {
        return await handlePropsGrade(req, slug, body);
      }
      if (req.method === 'POST' && parts[2] === 'host' && parts[3] === 'props' && parts[4] === 'sync-official') {
        return await handlePropsSyncOfficial(req, slug);
      }
    }

    return jsonResponse({ error: 'not_found' }, 404);
  } catch (err) {
    const message = err instanceof Error ? err.message : 'server_error';
    console.error('squares-api', message);
    return jsonResponse({ error: 'server_error' }, 500);
  }
});
