/**
 * Confirm a stored final against ESPN before any score grades it.
 *
 * refresh_live_scores and auto_refresh_games still take scores from The
 * Odds API. That feed has marked games final on a partial score (22-21
 * for a basketball game whose real final was 97-70, and 1-1 for hockey
 * games that ended 2-3 and 3-2). Once status is final the score is not
 * fetched again, and grading trusted it.
 *
 * This module asks ESPN's public scoreboard. Grading proceeds only when
 * ESPN has that game final and the score for each team matches the score
 * we would grade from. A mismatch, an unreachable scoreboard, or a game
 * we cannot match leaves the pick ungraded for this run. Nothing here
 * writes a score, a leg, or a ledger row.
 */

export interface StoredFinal {
  id: string;
  sport: string | null;
  league: string | null;
  homeTeam: string;
  awayTeam: string;
  homeScore: number;
  awayScore: number;
  startTime: string | null;
}

export interface EspnCompetitor {
  score: number;
  names: string[];
}

export interface EspnGame {
  espnEventId: string;
  completed: boolean;
  /** ESPN commence time, when the scoreboard sent one. */
  startTime: string | null;
  competitors: EspnCompetitor[];
}

/** An adjacent-day game is the same game only this close to the stored commence time. */
export const ADJACENT_START_WINDOW_MS = 6 * 60 * 60 * 1000;

export type ScoreSkipReason = 'mismatch' | 'unreachable' | 'unmatched' | 'not_final';

export type ConfirmDecision =
  | { action: 'grade'; espnEventId: string }
  | { action: 'skip'; reason: ScoreSkipReason; warning: string };

interface LoadResult {
  ok: boolean;
  games: EspnGame[];
  detail: string;
}

export interface EspnConfirmDeps {
  fetch?: typeof fetch;
  /** Reused for one grading run. Do not keep it on a module global: isolates are reused. */
  cache?: Map<string, LoadResult>;
}

const ESPN_ORIGIN = 'https://site.api.espn.com/apis/site/v2/sports';

/** Odds API sport/league → ESPN scoreboard path. College boards need a group or they return a featured subset. */
const LEAGUE_PATHS: Record<string, string> = {
  'basketball/nba': 'basketball/nba',
  'basketball/ncaab': 'basketball/mens-college-basketball',
  'football/nfl': 'football/nfl',
  'football/ncaaf': 'football/college-football',
  'baseball/mlb': 'baseball/mlb',
  'hockey/nhl': 'hockey/nhl',
  'mma/mma': 'mma/ufc',
  'soccer/epl': 'soccer/eng.1',
  'soccer/la liga': 'soccer/esp.1',
  'soccer/serie a': 'soccer/ita.1',
  'soccer/bundesliga': 'soccer/ger.1',
  'soccer/ligue 1': 'soccer/fra.1',
  'soccer/mls': 'soccer/usa.1',
};

const COLLEGE_GROUPS: Record<string, string> = {
  'basketball/mens-college-basketball': '50',
  'football/college-football': '80',
};

export function normTeam(name: string): string {
  return name
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/&/g, ' and ')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim()
    .replace(/\s+/g, ' ');
}

export function espnLeaguePath(sport: string | null | undefined, league: string | null | undefined): string | null {
  const key = `${sport ?? ''}/${league ?? ''}`.trim().toLowerCase();
  return LEAGUE_PATHS[key] ?? null;
}

/** ESPN scoreboards are grouped by the US Eastern calendar date. */
export function easternDate(iso: string | null | undefined): string | null {
  if (!iso) return null;
  const ms = Date.parse(iso);
  if (!Number.isFinite(ms)) return null;
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone: 'America/New_York',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(new Date(ms));
  const year = parts.find((part) => part.type === 'year')?.value;
  const month = parts.find((part) => part.type === 'month')?.value;
  const day = parts.find((part) => part.type === 'day')?.value;
  if (!year || !month || !day) return null;
  return `${year}${month}${day}`;
}

export function shiftDate(yyyymmdd: string, days: number): string {
  const year = Number(yyyymmdd.slice(0, 4));
  const month = Number(yyyymmdd.slice(4, 6));
  const day = Number(yyyymmdd.slice(6, 8));
  const utc = new Date(Date.UTC(year, month - 1, day + days));
  const yy = utc.getUTCFullYear();
  const mm = String(utc.getUTCMonth() + 1).padStart(2, '0');
  const dd = String(utc.getUTCDate()).padStart(2, '0');
  return `${yy}${mm}${dd}`;
}

export function scoreboardUrl(
  sport: string | null | undefined,
  league: string | null | undefined,
  yyyymmdd: string,
): string | null {
  const path = espnLeaguePath(sport, league);
  if (!path || !/^\d{8}$/.test(yyyymmdd)) return null;
  const url = new URL(`${ESPN_ORIGIN}/${path}/scoreboard`);
  url.searchParams.set('dates', yyyymmdd);
  url.searchParams.set('limit', '1000');
  const groups = COLLEGE_GROUPS[path];
  if (groups) url.searchParams.set('groups', groups);
  return url.toString();
}

function text(value: unknown): string {
  return typeof value === 'string' ? value.trim() : '';
}

function teamNames(team: unknown): string[] {
  if (!team || typeof team !== 'object') return [];
  const row = team as { displayName?: unknown; shortDisplayName?: unknown; name?: unknown; location?: unknown };
  const location = text(row.location);
  const name = text(row.name);
  const names = [text(row.displayName), text(row.shortDisplayName), name, location];
  if (location && name) names.push(`${location} ${name}`);
  return names.filter((value) => value.length > 0);
}

export function parseScoreboard(payload: unknown): EspnGame[] {
  const events = payload && typeof payload === 'object' && Array.isArray((payload as { events?: unknown }).events)
    ? (payload as { events: unknown[] }).events
    : [];
  const games: EspnGame[] = [];
  for (const event of events) {
    if (!event || typeof event !== 'object') continue;
    const rec = event as { id?: unknown; date?: unknown; competitions?: unknown };
    const competitions = Array.isArray(rec.competitions) ? rec.competitions : [];
    const comp = competitions[0];
    if (!comp || typeof comp !== 'object') continue;
    const compRow = comp as { date?: unknown; startDate?: unknown; status?: { type?: { completed?: unknown; name?: unknown } }; competitors?: unknown };
    const status = compRow.status?.type;
    const statusName = text(status?.name);
    const completed = status?.completed === true || statusName === 'STATUS_FINAL' || statusName.startsWith('STATUS_FINAL_');
    const startTime = isoTime(compRow.startDate) ?? isoTime(compRow.date) ?? isoTime(rec.date);
    const rawCompetitors = compRow.competitors;
    if (!Array.isArray(rawCompetitors)) continue;
    const competitors: EspnCompetitor[] = [];
    for (const raw of rawCompetitors) {
      if (!raw || typeof raw !== 'object') continue;
      const row = raw as { score?: unknown; team?: unknown };
      if (row.score == null || row.score === '') continue;
      const score = Number(row.score);
      if (!Number.isFinite(score)) continue;
      const names = teamNames(row.team);
      if (names.length === 0) continue;
      competitors.push({ score, names });
    }
    if (competitors.length < 2) continue;
    games.push({
      espnEventId: text(rec.id),
      completed,
      startTime,
      competitors,
    });
  }
  return games;
}

function competitorFor(game: EspnGame, team: string): EspnCompetitor | null {
  const want = normTeam(team);
  if (!want) return null;
  const hits = game.competitors.filter((competitor) => competitor.names.some((name) => normTeam(name) === want));
  return hits.length === 1 ? hits[0] : null;
}

export function matchGames(event: { homeTeam: string; awayTeam: string }, games: EspnGame[]): EspnGame[] {
  return games.filter((game) => {
    const home = competitorFor(game, event.homeTeam);
    const away = competitorFor(game, event.awayTeam);
    return home != null && away != null && home !== away;
  });
}

function isoTime(value: unknown): string | null {
  const raw = text(value);
  if (!raw) return null;
  const ms = Date.parse(raw);
  return Number.isFinite(ms) ? new Date(ms).toISOString() : null;
}

/** True only when both instants parse and are at most 6 hours apart. */
export function adjacentStartWithinWindow(espnStart: string | null, storedStart: string | null): boolean {
  if (!espnStart || !storedStart) return false;
  const espn = Date.parse(espnStart);
  const stored = Date.parse(storedStart);
  if (!Number.isFinite(espn) || !Number.isFinite(stored)) return false;
  return Math.abs(espn - stored) <= ADJACENT_START_WINDOW_MS;
}

function skip(reason: ScoreSkipReason, warning: string): ConfirmDecision {
  return { action: 'skip', reason, warning };
}

export function decisionForGame(event: StoredFinal, game: EspnGame): ConfirmDecision {
  const home = competitorFor(game, event.homeTeam);
  const away = competitorFor(game, event.awayTeam);
  if (!home || !away || home === away) {
    return skip(
      'unmatched',
      `[espn-score] event ${event.id}: ESPN event ${game.espnEventId} did not match ${event.awayTeam} @ ${event.homeTeam}; leaving picks ungraded this run`,
    );
  }
  if (!game.completed) {
    return skip(
      'not_final',
      `[espn-score] event ${event.id}: ESPN event ${game.espnEventId} is not final (DB ${event.awayScore}-${event.homeScore}); leaving picks ungraded this run`,
    );
  }
  if (home.score === event.homeScore && away.score === event.awayScore) {
    return { action: 'grade', espnEventId: game.espnEventId };
  }
  return skip(
    'mismatch',
    `[espn-score] event ${event.id}: DB final ${event.awayScore}-${event.homeScore} (${event.awayTeam} @ ${event.homeTeam}) does not match ESPN final ${away.score}-${home.score} (espn event ${game.espnEventId}); leaving picks ungraded`,
  );
}

async function loadScoreboard(url: string, deps: EspnConfirmDeps): Promise<LoadResult> {
  const cached = deps.cache?.get(url);
  if (cached) return cached;
  const fetchImpl = deps.fetch ?? globalThis.fetch;
  let result: LoadResult;
  try {
    const response = await fetchImpl(url, {
      headers: { accept: 'application/json', 'user-agent': 'Booki/score-check' },
      signal: AbortSignal.timeout(8_000),
    });
    if (!response.ok) {
      result = { ok: false, games: [], detail: `HTTP ${response.status}` };
    } else {
      result = { ok: true, games: parseScoreboard(await response.json()), detail: '' };
    }
  } catch (err) {
    result = { ok: false, games: [], detail: err instanceof Error ? err.message : 'fetch failed' };
  }
  deps.cache?.set(url, result);
  return result;
}

/**
 * Look up one stored final. The Eastern date of start_time is the ESPN
 * board. The days on either side are checked only when that board fails
 * or does not list the two teams. A game from an adjacent day counts only
 * when its ESPN start is within 6 hours of the stored commence time. Two
 * matches, a missing start, or a start outside that window leaves the
 * pick ungraded.
 */
export async function confirmStoredFinal(event: StoredFinal, deps?: EspnConfirmDeps): Promise<ConfirmDecision> {
  const homeScore = Number(event.homeScore);
  const awayScore = Number(event.awayScore);
  const stored: StoredFinal = {
    ...event,
    id: String(event.id),
    homeScore,
    awayScore,
  };
  if (!Number.isFinite(homeScore) || !Number.isFinite(awayScore)) {
    return skip(
      'unmatched',
      `[espn-score] event ${stored.id}: stored final score is not a number; leaving picks ungraded this run`,
    );
  }

  const primary = easternDate(stored.startTime);
  if (!espnLeaguePath(stored.sport, stored.league) || !primary) {
    return skip(
      'unmatched',
      `[espn-score] event ${stored.id}: no ESPN scoreboard for ${stored.sport ?? '?'}/${stored.league ?? '?'} at ${stored.startTime ?? '?'}; leaving picks ungraded this run`,
    );
  }

  const local: EspnConfirmDeps = {
    fetch: deps?.fetch,
    cache: deps?.cache ?? new Map(),
  };
  const dates = [primary, shiftDate(primary, -1), shiftDate(primary, 1)];
  let reached = false;
  let failure = '';
  let primaryHits: EspnGame[] | null = null;
  const adjacentHits: EspnGame[] = [];

  for (let index = 0; index < dates.length; index++) {
    const url = scoreboardUrl(stored.sport, stored.league, dates[index]);
    if (!url) continue;
    const loaded = await loadScoreboard(url, local);
    if (!loaded.ok) {
      failure = loaded.detail;
      continue;
    }
    reached = true;
    const hits = matchGames(stored, loaded.games);
    if (index === 0) {
      primaryHits = hits;
      if (hits.length > 0) break;
      continue;
    }
    adjacentHits.push(...hits);
  }

  if (!reached) {
    return skip(
      'unreachable',
      `[espn-score] event ${stored.id}: ESPN scoreboard could not be reached (${failure || 'no response'}); leaving picks ungraded this run`,
    );
  }
  if (primaryHits && primaryHits.length > 1) {
    return skip(
      'unmatched',
      `[espn-score] event ${stored.id}: ${primaryHits.length} ESPN games matched ${stored.awayTeam} @ ${stored.homeTeam} on ${primary}; leaving picks ungraded this run`,
    );
  }
  if (primaryHits && primaryHits.length === 1) {
    return decisionForGame(stored, primaryHits[0]);
  }
  if (adjacentHits.length > 1) {
    return skip(
      'unmatched',
      `[espn-score] event ${stored.id}: ${adjacentHits.length} ESPN games matched ${stored.awayTeam} @ ${stored.homeTeam} on an adjacent day; leaving picks ungraded this run`,
    );
  }
  if (adjacentHits.length === 1) {
    const game = adjacentHits[0];
    if (!game.startTime) {
      return skip(
        'unmatched',
        `[espn-score] event ${stored.id}: adjacent ESPN event ${game.espnEventId} has no start time; leaving picks ungraded this run`,
      );
    }
    if (!adjacentStartWithinWindow(game.startTime, stored.startTime)) {
      return skip(
        'unmatched',
        `[espn-score] event ${stored.id}: adjacent ESPN event ${game.espnEventId} starts ${game.startTime}, more than 6 hours from ${stored.startTime}; leaving picks ungraded this run`,
      );
    }
    return decisionForGame(stored, game);
  }
  return skip(
    'unmatched',
    `[espn-score] event ${stored.id}: no single ESPN final matched ${stored.awayTeam} @ ${stored.homeTeam}; leaving picks ungraded this run`,
  );
}

/** Log and refuse the grade. Callers write nothing when this returns false. */
export async function gateFinalGrade(event: StoredFinal, deps?: EspnConfirmDeps): Promise<boolean> {
  const decision = await confirmStoredFinal(event, deps);
  if (decision.action === 'skip') {
    console.warn(decision.warning);
    return false;
  }
  return true;
}
