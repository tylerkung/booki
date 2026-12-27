/**
 * Pure Super Bowl Squares helpers. Loaded by the /squares page and by
 * tests/squares.test.mjs. No DOM, no network.
 */
(function (root) {
  const PROP_IDS = [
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
  ];

  const QUARTERS = ['q1', 'half', 'q3', 'final'];

  function lastDigit(score) {
    const n = Number(score);
    if (!Number.isFinite(n)) return null;
    return Math.abs(Math.trunc(n)) % 10;
  }

  /**
   * Winning cell for a quarter. top_digits[col] is the top/away team's last
   * digit; left_digits[row] is the left/home team's last digit.
   */
  function quarterWinner(topScore, leftScore, topDigits, leftDigits) {
    const topDigit = lastDigit(topScore);
    const leftDigit = lastDigit(leftScore);
    if (topDigit == null || leftDigit == null) return null;
    if (!Array.isArray(topDigits) || !Array.isArray(leftDigits)) return null;
    const col = topDigits.indexOf(topDigit);
    const row = leftDigits.indexOf(leftDigit);
    if (col < 0 || row < 0) return null;
    return {
      row: row,
      col: col,
      topDigit: topDigit,
      leftDigit: leftDigit,
      pair: topDigit + '-' + leftDigit,
    };
  }

  function digitPairLabel(teamTop, teamLeft, topDigit, leftDigit) {
    return String(teamTop || 'Top') + ' ' + topDigit + ' · ' + String(teamLeft || 'Left') + ' ' + leftDigit;
  }

  function cellDigitPair(row, col, topDigits, leftDigits, teamTop, teamLeft) {
    if (!Array.isArray(topDigits) || !Array.isArray(leftDigits)) return null;
    const topDigit = topDigits[col];
    const leftDigit = leftDigits[row];
    if (topDigit == null || leftDigit == null) return null;
    return {
      topDigit: topDigit,
      leftDigit: leftDigit,
      label: digitPairLabel(teamTop, teamLeft, topDigit, leftDigit),
    };
  }

  function deriveInitials(name) {
    const parts = String(name || '')
      .trim()
      .split(/\s+/)
      .filter(Boolean);
    if (parts.length === 0) return '';
    if (parts.length === 1) {
      return parts[0].replace(/[^A-Za-z0-9]/g, '').slice(0, 3).toUpperCase();
    }
    const first = parts[0].replace(/[^A-Za-z0-9]/g, '');
    const last = parts[parts.length - 1].replace(/[^A-Za-z0-9]/g, '');
    const raw = (first.charAt(0) + last.charAt(0) + (last.charAt(1) || '')).toUpperCase();
    return raw.slice(0, 3);
  }

  function normalizeInitials(value) {
    return String(value || '')
      .replace(/[^A-Za-z0-9]/g, '')
      .slice(0, 3)
      .toUpperCase();
  }

  function claimedCount(cells) {
    if (!Array.isArray(cells)) return 0;
    return cells.filter(function (cell) {
      return cell && cell.guest_token;
    }).length;
  }

  function guestCells(cells, guestToken) {
    if (!guestToken || !Array.isArray(cells)) return [];
    return cells.filter(function (cell) {
      return cell && cell.guest_token === guestToken;
    });
  }

  /**
   * Client-side preflight matching the atomic claim RPC. The server still
   * decides; this is what the unit tests lock down.
   */
  function validateClaim(opts) {
    const cells = opts.cells || [];
    const wanted = opts.wanted || [];
    const guestToken = opts.guestToken;
    const maxSquares = opts.maxSquaresPerGuest;
    const status = opts.status || 'open';

    if (status !== 'open') {
      return { ok: false, error: 'locked', message: 'This board is locked.' };
    }
    if (!guestToken) {
      return { ok: false, error: 'guest_token', message: 'Missing guest token.' };
    }
    if (!wanted.length) {
      return { ok: false, error: 'empty', message: 'Pick at least one square.' };
    }

    const byKey = {};
    const taken = [];
    cells.forEach(function (cell) {
      byKey[cell.row_idx + ':' + cell.col_idx] = cell;
    });

    for (let i = 0; i < wanted.length; i++) {
      const row = Number(wanted[i].row);
      const col = Number(wanted[i].col);
      if (!Number.isInteger(row) || !Number.isInteger(col) || row < 0 || row > 9 || col < 0 || col > 9) {
        return { ok: false, error: 'coords', message: 'Square is off the board.' };
      }
      const existing = byKey[row + ':' + col];
      if (existing && existing.guest_token && existing.guest_token !== guestToken) {
        taken.push({ row: row, col: col });
      }
    }

    if (taken.length) {
      const first = taken[0];
      return {
        ok: false,
        error: 'conflict',
        status: 409,
        row: first.row,
        col: first.col,
        taken: taken,
        message: conflictMessage(taken),
      };
    }

    const already = guestCells(cells, guestToken).length;
    const adding = wanted.filter(function (item) {
      const existing = byKey[item.row + ':' + item.col];
      return !(existing && existing.guest_token === guestToken);
    }).length;

    if (maxSquares != null && maxSquares !== '' && Number(maxSquares) > 0) {
      if (already + adding > Number(maxSquares)) {
        return {
          ok: false,
          error: 'max_squares',
          status: 409,
          message: 'This board allows ' + maxSquares + ' squares per guest.',
        };
      }
    }

    return { ok: true, adding: adding, already: already };
  }

  function scoreProps(picks, results) {
    const safePicks = picks || {};
    const safeResults = results || {};
    let correct = 0;
    let graded = 0;
    const breakdown = PROP_IDS.map(function (id) {
      const actual = safeResults[id];
      const pick = safePicks[id];
      let state = 'pending';
      if (actual != null && actual !== '') {
        graded += 1;
        if (pick != null && pick === actual) {
          correct += 1;
          state = 'correct';
        } else {
          state = 'missed';
        }
      }
      return { id: id, pick: pick || null, actual: actual || null, state: state };
    });
    return { correct: correct, graded: graded, total: PROP_IDS.length, breakdown: breakdown };
  }

  function combinedFinal(scores) {
    if (!scores || !scores.final) return null;
    const top = Number(scores.final.top);
    const left = Number(scores.final.left);
    if (!Number.isFinite(top) || !Number.isFinite(left)) return null;
    return top + left;
  }

  function tiebreakerDiff(guess, scores) {
    const total = combinedFinal(scores);
    const n = Number(guess);
    if (total == null || !Number.isFinite(n)) return null;
    return Math.abs(n - total);
  }

  /**
   * Rank party entries: more correct props first, then closer tiebreaker
   * once a Final combined score exists. Stable on guest_name.
   */
  function rankPropEntries(entries, results, scores) {
    const list = (entries || []).map(function (entry) {
      const scored = scoreProps(entry.picks, results);
      return {
        guest_token: entry.guest_token,
        guest_name: entry.guest_name,
        picks: entry.picks,
        tiebreaker_total: entry.tiebreaker_total,
        correct: scored.correct,
        graded: scored.graded,
        diff: tiebreakerDiff(entry.tiebreaker_total, scores),
      };
    });
    list.sort(function (a, b) {
      if (b.correct !== a.correct) return b.correct - a.correct;
      if (a.diff != null && b.diff != null && a.diff !== b.diff) return a.diff - b.diff;
      if (a.diff != null && b.diff == null) return -1;
      if (a.diff == null && b.diff != null) return 1;
      return String(a.guest_name || '').localeCompare(String(b.guest_name || ''));
    });
    list.forEach(function (row, index) {
      row.rank = index + 1;
    });
    return list;
  }

  function latestScoredQuarter(scores) {
    if (!scores) return null;
    for (let i = QUARTERS.length - 1; i >= 0; i--) {
      const key = QUARTERS[i];
      const row = scores[key];
      if (row && Number.isFinite(Number(row.top)) && Number.isFinite(Number(row.left))) {
        return key;
      }
    }
    return null;
  }

  function fisherYates(values, randomInt) {
    const arr = values.slice();
    const rand = randomInt || function (max) {
      return Math.floor(Math.random() * max);
    };
    for (let i = arr.length - 1; i > 0; i--) {
      const j = rand(i + 1);
      const tmp = arr[i];
      arr[i] = arr[j];
      arr[j] = tmp;
    }
    return arr;
  }

  function boardEtag(version, propsLockedAt, scope) {
    return 'W/"v' + String(version || 0) + '-p' + String(propsLockedAt || '') + '-s' + String(scope || 'public') + '"';
  }

  function parseSlugFromLocation(loc) {
    const path = (loc && loc.pathname) || '';
    const search = (loc && loc.search) || '';
    const params = new URLSearchParams(search);
    const querySlug = params.get('b');
    if (querySlug) return querySlug.trim();
    const match = path.match(/\/squares\/([^/?#]+)/i);
    if (!match) return '';
    const slug = decodeURIComponent(match[1]);
    if (!slug || slug === 'index.html') return '';
    return slug;
  }

  function sharePath(slug) {
    return '/squares/' + encodeURIComponent(slug);
  }

  function isValidEmail(value) {
    return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(String(value || '').trim());
  }

  /**
   * Which claim/host panel to show. Host Mode never falls through to the
   * guest Claim form, including after Edit or Clear Square.
   */
  function coordLabel(row, col) {
    return 'R' + (Number(row) + 1) + '·C' + (Number(col) + 1);
  }

  function conflictMessage(taken) {
    const list = (taken || []).map(function (item) {
      return coordLabel(item.row, item.col);
    });
    if (!list.length) return 'A square was just claimed — board refreshed';
    if (list.length === 1) return list[0] + ' was just claimed — board refreshed';
    return list.join(', ') + ' were just claimed — board refreshed';
  }

  function parsePerSquareAmount(note) {
    const match = String(note || '').match(/\$(\d+(?:\.\d+)?)/);
    if (!match) return null;
    const amount = Number(match[1]);
    return Number.isFinite(amount) ? amount : null;
  }

  function remainingAllowance(maxSquares, alreadyClaimed) {
    if (maxSquares == null || maxSquares === '' || Number(maxSquares) <= 0) return Infinity;
    return Math.max(0, Number(maxSquares) - Number(alreadyClaimed || 0));
  }

  function claimPanelKind(opts) {
    const isHost = Boolean(opts && opts.isHost);
    const status = (opts && opts.status) || 'open';
    if (status !== 'open') return 'frozen';
    if (isHost) return opts.hostCell ? 'host-edit' : 'host-idle';
    if (opts && opts.mineSelected) return 'guest-release';
    return 'guest-claim';
  }

  const api = {
    PROP_IDS: PROP_IDS,
    QUARTERS: QUARTERS,
    lastDigit: lastDigit,
    quarterWinner: quarterWinner,
    digitPairLabel: digitPairLabel,
    cellDigitPair: cellDigitPair,
    deriveInitials: deriveInitials,
    normalizeInitials: normalizeInitials,
    claimedCount: claimedCount,
    guestCells: guestCells,
    validateClaim: validateClaim,
    scoreProps: scoreProps,
    combinedFinal: combinedFinal,
    tiebreakerDiff: tiebreakerDiff,
    rankPropEntries: rankPropEntries,
    latestScoredQuarter: latestScoredQuarter,
    fisherYates: fisherYates,
    boardEtag: boardEtag,
    parseSlugFromLocation: parseSlugFromLocation,
    sharePath: sharePath,
    isValidEmail: isValidEmail,
    claimPanelKind: claimPanelKind,
    coordLabel: coordLabel,
    conflictMessage: conflictMessage,
    parsePerSquareAmount: parsePerSquareAmount,
    remainingAllowance: remainingAllowance,
  };

  root.SquaresLogic = api;
  if (typeof module !== 'undefined' && module.exports) {
    module.exports = api;
  }
})(typeof globalThis !== 'undefined' ? globalThis : this);
