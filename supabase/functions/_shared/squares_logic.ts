/**
 * Shared Super Bowl Squares rules for the squares-api function.
 * Keep PROP_IDS in lockstep with landing/squares/props-template.js.
 */

export const PROP_IDS = [
  'coin_toss',
  'anthem_length',
  'first_score_type',
  'first_scoring_team',
  'halftime_opener',
  'longest_td',
  'lead_changes',
  'overtime',
  'gatorade_color',
  'mvp_position',
] as const;

export type PropId = (typeof PROP_IDS)[number];

export const PROP_OPTIONS: Record<PropId, readonly string[]> = {
  coin_toss: ['heads', 'tails'],
  anthem_length: ['under_2', 'over_2'],
  first_score_type: ['touchdown', 'fg_safety'],
  first_scoring_team: ['team_top', 'team_left'],
  halftime_opener: ['solo', 'medley'],
  longest_td: ['under_35_5', 'over_35_5'],
  lead_changes: ['0_2', '3_4', '5_plus'],
  overtime: ['yes', 'no'],
  gatorade_color: ['orange', 'yellow_lime', 'blue', 'clear'],
  mvp_position: ['qb', 'wr_rb', 'defense'],
};

export const QUARTERS = ['q1', 'half', 'q3', 'final'] as const;
export const BOARD_SIZES = [25, 50, 100] as const;

export function normalizeBoardSize(value: unknown): 25 | 50 | 100 {
  const n = Number(value);
  if (n === 25 || n === 50 || n === 100) return n;
  return 100;
}

export function boardDims(boardSize: unknown): { size: 25 | 50 | 100; rows: number; cols: number } {
  const size = normalizeBoardSize(boardSize);
  if (size === 25) return { size: 25, rows: 5, cols: 5 };
  if (size === 50) return { size: 50, rows: 5, cols: 10 };
  return { size: 100, rows: 10, cols: 10 };
}

export function normalizeUnsoldRule(value: unknown): 'rollover' | 'host_keeps' {
  return value === 'host_keeps' ? 'host_keeps' : 'rollover';
}

export function lastDigit(score: unknown): number | null {
  const n = Number(score);
  if (!Number.isFinite(n)) return null;
  return Math.abs(Math.trunc(n)) % 10;
}

export function axisCellIndex(digit: number, digits: number[], axisCount: number): number {
  const idx = digits.indexOf(digit);
  if (idx < 0) return -1;
  return Math.floor(idx / (10 / axisCount));
}

export function quarterWinner(
  topScore: unknown,
  leftScore: unknown,
  topDigits: number[] | null | undefined,
  leftDigits: number[] | null | undefined,
  boardSize?: unknown,
): { row: number; col: number; topDigit: number; leftDigit: number } | null {
  const topDigit = lastDigit(topScore);
  const leftDigit = lastDigit(leftScore);
  if (topDigit == null || leftDigit == null) return null;
  if (!Array.isArray(topDigits) || !Array.isArray(leftDigits)) return null;
  const dims = boardDims(boardSize);
  const col = axisCellIndex(topDigit, topDigits, dims.cols);
  const row = axisCellIndex(leftDigit, leftDigits, dims.rows);
  if (col < 0 || row < 0) return null;
  return { row, col, topDigit, leftDigit };
}

export function fisherYatesDigits(randomInt?: (max: number) => number): number[] {
  const arr = [0, 1, 2, 3, 4, 5, 6, 7, 8, 9];
  const rand = randomInt ?? ((max: number) => {
    const buf = new Uint32Array(1);
    crypto.getRandomValues(buf);
    return buf[0] % max;
  });
  for (let i = arr.length - 1; i > 0; i--) {
    const j = rand(i + 1);
    const tmp = arr[i];
    arr[i] = arr[j];
    arr[j] = tmp;
  }
  return arr;
}

export function isPropId(value: string): value is PropId {
  return (PROP_IDS as readonly string[]).includes(value);
}

export function validatePicks(picks: unknown): { ok: true; picks: Record<string, string> } | { ok: false; error: string } {
  if (!picks || typeof picks !== 'object' || Array.isArray(picks)) {
    return { ok: false, error: 'picks must be an object' };
  }
  const input = picks as Record<string, unknown>;
  const out: Record<string, string> = {};
  for (const id of PROP_IDS) {
    const value = input[id];
    if (value == null || value === '') continue;
    if (typeof value !== 'string' || !PROP_OPTIONS[id].includes(value)) {
      return { ok: false, error: `invalid pick for ${id}` };
    }
    out[id] = value;
  }
  return { ok: true, picks: out };
}

export function boardEtag(version: number, propsLockedAt: string | null, scope: string): string {
  return `W/"v${version}-p${propsLockedAt ?? ''}-s${scope}"`;
}

export function slugifyTitle(title: string): string {
  const base = title
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 24);
  return base || 'squares';
}

export const BOARD_CODE_ALPHABET = '23456789abcdefghjkmnpqrstuvwxyz';

export function randomBoardCode(length = 6): string {
  const bytes = new Uint8Array(length);
  crypto.getRandomValues(bytes);
  let out = '';
  for (let i = 0; i < length; i++) {
    out += BOARD_CODE_ALPHABET[bytes[i] % BOARD_CODE_ALPHABET.length];
  }
  return out;
}

export function randomSlugSuffix(length = 6): string {
  return randomBoardCode(length);
}

export function normalizeInitials(value: string): string {
  return value.replace(/[^A-Za-z0-9]/g, '').slice(0, 3).toUpperCase();
}

export function sanitizeName(value: unknown): string {
  return String(value ?? '').trim().slice(0, 40);
}
