/**
 * Pure Super Bowl Squares helpers. Loaded by the /squares page and by
 * tests/squares.test.mjs. No DOM, no network.
 */
(function (root) {
  const PROP_IDS = [
    'coin_toss',
    'coin_toss_winner',
    'anthem_length',
    'first_score_type',
    'first_scoring_team',
    'first_td_type',
    'longest_td',
    'turnover_first_half',
    'missed_kick',
    'fourth_down_first_half',
    'lead_changes',
    'overtime',
    'exact_combined_final',
    'surprise_guest',
    'outfit_changes',
    'first_song_energy',
    'bold_halftime_call',
    'mvp_position',
    'gatorade_color',
    'exact_winning_margin',
  ];
  const NUMBER_PROP_IDS = ['exact_combined_final', 'exact_winning_margin'];
  const TEXT_PROP_IDS = ['bold_halftime_call'];

  const QUARTERS = ['q1', 'half', 'q3', 'final'];
  const QUARTER_LABELS = { q1: 'Q1', half: 'Halftime', q3: 'Q3', final: 'Final' };
  const BOARD_SIZES = [25, 50, 100];

  function lastDigit(score) {
    const n = Number(score);
    if (!Number.isFinite(n)) return null;
    return Math.abs(Math.trunc(n)) % 10;
  }

  function normalizeBoardSize(value) {
    const n = Number(value);
    return BOARD_SIZES.indexOf(n) >= 0 ? n : 100;
  }

  function boardDims(boardSize) {
    const size = normalizeBoardSize(boardSize);
    if (size === 25) return { size: 25, rows: 5, cols: 5 };
    if (size === 50) return { size: 50, rows: 5, cols: 10 };
    return { size: 100, rows: 10, cols: 10 };
  }

  function axisCellIndex(digit, digits, axisCount) {
    if (!Array.isArray(digits)) return -1;
    const idx = digits.indexOf(digit);
    if (idx < 0) return -1;
    return Math.floor(idx / (10 / axisCount));
  }

  function axisCellDigits(digits, cellIndex, axisCount) {
    if (!Array.isArray(digits) || cellIndex < 0) return [];
    if (axisCount >= 10) return digits[cellIndex] == null ? [] : [digits[cellIndex]];
    const a = digits[cellIndex * 2];
    const b = digits[cellIndex * 2 + 1];
    return [a, b].filter(function (d) { return d != null; });
  }

  function axisHeaderLabel(digits, cellIndex, axisCount, locked) {
    if (!locked) return '?';
    const owned = axisCellDigits(digits, cellIndex, axisCount);
    return owned.length ? owned.join(' · ') : '?';
  }

  function digitsCoverZeroToNine(digits) {
    if (!Array.isArray(digits) || digits.length !== 10) return false;
    const seen = {};
    for (let i = 0; i < digits.length; i++) {
      const d = Number(digits[i]);
      if (!Number.isInteger(d) || d < 0 || d > 9 || seen[d]) return false;
      seen[d] = true;
    }
    return true;
  }

  /**
   * Winning cell for a quarter. Digits stay a permutation of 0–9.
   * A 10-cell axis maps digit index i to cell i. A 5-cell axis maps
   * floor(index / 2) so each cell owns two digits.
   */
  function quarterWinner(topScore, leftScore, topDigits, leftDigits, boardSize) {
    const topDigit = lastDigit(topScore);
    const leftDigit = lastDigit(leftScore);
    if (topDigit == null || leftDigit == null) return null;
    if (!Array.isArray(topDigits) || !Array.isArray(leftDigits)) return null;
    const dims = boardDims(boardSize);
    const col = axisCellIndex(topDigit, topDigits, dims.cols);
    const row = axisCellIndex(leftDigit, leftDigits, dims.rows);
    if (col < 0 || row < 0) return null;
    return {
      row: row,
      col: col,
      topDigit: topDigit,
      leftDigit: leftDigit,
      pair: topDigit + '-' + leftDigit,
    };
  }

  function reverseWinner(topScore, leftScore, topDigits, leftDigits, boardSize) {
    return quarterWinner(leftScore, topScore, topDigits, leftDigits, boardSize);
  }

  function sameCell(a, b) {
    return Boolean(a && b && a.row === b.row && a.col === b.col);
  }

  function cellClaimed(cells, row, col) {
    const cell = (cells || []).find(function (item) {
      return item.row_idx === row && item.col_idx === col;
    });
    return Boolean(cell && (cell.claimed || cell.guest_token || cell.guest_initials));
  }

  function quarterLabel(key) {
    return QUARTER_LABELS[key] || key;
  }

  function digitPairLabel(teamTop, teamLeft, topDigit, leftDigit) {
    return String(teamTop || 'Top') + ' ' + topDigit + ' · ' + String(teamLeft || 'Left') + ' ' + leftDigit;
  }

  function cellDigitPair(row, col, topDigits, leftDigits, teamTop, teamLeft) {
    if (!Array.isArray(topDigits) || !Array.isArray(leftDigits)) return null;
    return cellDigitPairs(row, col, topDigits, leftDigits, teamTop, teamLeft, 100);
  }

  function cellDigitPairs(row, col, topDigits, leftDigits, teamTop, teamLeft, boardSize) {
    if (!Array.isArray(topDigits) || !Array.isArray(leftDigits)) return null;
    const dims = boardDims(boardSize);
    const topOwned = axisCellDigits(topDigits, col, dims.cols);
    const leftOwned = axisCellDigits(leftDigits, row, dims.rows);
    if (!topOwned.length || !leftOwned.length) return null;
    const labels = [];
    topOwned.forEach(function (topDigit) {
      leftOwned.forEach(function (leftDigit) {
        labels.push(digitPairLabel(teamTop, teamLeft, topDigit, leftDigit));
      });
    });
    const topLabel = String(teamTop || 'Top') + ' ' + topOwned.join(' or ');
    const leftLabel = String(teamLeft || 'Left') + ' ' + leftOwned.join(' or ');
    return {
      topDigit: topOwned[0],
      leftDigit: leftOwned[0],
      topDigits: topOwned,
      leftDigits: leftOwned,
      label: topLabel + ' · ' + leftLabel,
      labels: labels,
    };
  }

  function periodTag(key) {
    if (key === 'half') return 'H';
    if (key === 'final') return 'F';
    if (key === 'q1') return 'Q1';
    if (key === 'q3') return 'Q3';
    return quarterLabel(key);
  }

  function rankOrdinal(rank) {
    const n = Number(rank);
    if (!Number.isFinite(n) || n < 1) return '—';
    const mod100 = n % 100;
    if (mod100 >= 11 && mod100 <= 13) return n + 'th';
    if (n % 10 === 1) return n + 'st';
    if (n % 10 === 2) return n + 'nd';
    if (n % 10 === 3) return n + 'rd';
    return n + 'th';
  }

  function holdSquaresCopy(count) {
    const n = Number(count) || 0;
    return 'You hold ' + n + ' square' + (n === 1 ? '' : 's') + '.';
  }

  function claimLimitCopy(maxSquares) {
    if (maxSquares == null || maxSquares === '' || Number(maxSquares) <= 0) {
      return 'You can claim as many open squares as you want.';
    }
    const n = Number(maxSquares);
    return 'You can claim up to ' + n + ' square' + (n === 1 ? '' : 's') + '.';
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

  function isPlaceholderGuestName(name) {
    const value = String(name || '').trim();
    return !value || /^Guest\s+\d+$/i.test(value);
  }

  function isGuestIdentityConfirmed(guest) {
    if (!guest) return false;
    if (isPlaceholderGuestName(guest.name)) return false;
    const initials = normalizeInitials(guest.initials);
    if (initials.length < 2) return false;
    if (guest.confirmed === false) return false;
    return true;
  }

  function applyGuestIdentity(board, token, name, initials) {
    const guestToken = String(token || '');
    const guestName = String(name || '').trim();
    const guestInitials = normalizeInitials(initials);
    let cellsUpdated = 0;
    let propsUpdated = 0;
    if (!board || !guestToken) return { cellsUpdated: cellsUpdated, propsUpdated: propsUpdated };
    (board.cells || []).forEach(function (cell) {
      if (cell.guest_token === guestToken) {
        cell.guest_name = guestName;
        cell.guest_initials = guestInitials;
        cellsUpdated += 1;
      }
    });
    (board.prop_entries || []).forEach(function (entry) {
      if (entry.guest_token === guestToken) {
        entry.guest_name = guestName;
        propsUpdated += 1;
      }
    });
    return { cellsUpdated: cellsUpdated, propsUpdated: propsUpdated };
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
      const dims = boardDims(opts.boardSize);
      if (!Number.isInteger(row) || !Number.isInteger(col) || row < 0 || row >= dims.rows || col < 0 || col >= dims.cols) {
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

  function closestGuessTokens(entries, propId, actual) {
    const target = Number(actual);
    if (!Number.isFinite(target)) return [];
    let best = Infinity;
    const scored = [];
    (entries || []).forEach(function (entry) {
      const guess = Number(entry && entry.picks && entry.picks[propId]);
      if (!Number.isFinite(guess)) return;
      const diff = Math.abs(guess - target);
      scored.push({ token: entry.guest_token, diff: diff });
      if (diff < best) best = diff;
    });
    return scored.filter(function (row) { return row.diff === best; }).map(function (row) { return row.token; });
  }

  function scoreProps(picks, results, context) {
    const safePicks = picks || {};
    const safeResults = results || {};
    const entries = (context && context.entries) || [];
    const guestToken = context && context.guestToken;
    let correct = 0;
    let graded = 0;
    const breakdown = PROP_IDS.map(function (id) {
      const actual = safeResults[id];
      const pick = safePicks[id];
      let state = 'pending';
      if (TEXT_PROP_IDS.indexOf(id) >= 0) {
        const awards = safeResults.bold_halftime_awards || {};
        if (actual != null && actual !== '') {
          graded += 1;
          if (guestToken && awards[guestToken]) {
            correct += 1;
            state = 'correct';
          } else if (pick == null || pick === '') {
            state = 'unpicked';
          } else {
            state = 'missed';
          }
        }
        return { id: id, pick: pick || null, actual: actual || null, state: state };
      }
      if (actual != null && actual !== '') {
        graded += 1;
        if (NUMBER_PROP_IDS.indexOf(id) >= 0) {
          const winners = closestGuessTokens(entries.length ? entries : [{ guest_token: guestToken, picks: safePicks }], id, actual);
          if (guestToken && winners.indexOf(guestToken) >= 0) {
            correct += 1;
            state = 'correct';
          } else if (!guestToken && pick != null && Number(pick) === Number(actual)) {
            correct += 1;
            state = 'correct';
          } else if (pick == null || pick === '') {
            state = 'unpicked';
          } else {
            state = 'missed';
          }
        } else if (pick != null && String(pick) === String(actual)) {
          correct += 1;
          state = 'correct';
        } else if (pick == null || pick === '') {
          state = 'unpicked';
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

  function winningMargin(scores) {
    if (!scores || !scores.final) return null;
    const top = Number(scores.final.top);
    const left = Number(scores.final.left);
    if (!Number.isFinite(top) || !Number.isFinite(left)) return null;
    return Math.abs(top - left);
  }

  function tiebreakerDiff(guess, scores) {
    const total = combinedFinal(scores);
    const n = Number(guess);
    if (total == null || !Number.isFinite(n)) return null;
    return Math.abs(n - total);
  }

  function marginDiff(guess, scores, results) {
    const actual = results && results.exact_winning_margin != null && results.exact_winning_margin !== ''
      ? Number(results.exact_winning_margin)
      : winningMargin(scores);
    const n = Number(guess);
    if (actual == null || !Number.isFinite(actual) || !Number.isFinite(n)) return null;
    return Math.abs(n - actual);
  }

  /**
   * Rank party entries: more correct props first, then closer tiebreaker
   * once a Final combined score exists. Stable on guest_name.
   */
  function rankPropEntries(entries, results, scores) {
    const list = (entries || []).map(function (entry) {
      const scored = scoreProps(entry.picks, results, { entries: entries, guestToken: entry.guest_token });
      const marginGuess = entry.picks && entry.picks.exact_winning_margin;
      const combinedGuess = (entry.picks && entry.picks.exact_combined_final) || entry.tiebreaker_total;
      return {
        guest_token: entry.guest_token,
        guest_name: entry.guest_name,
        picks: entry.picks,
        tiebreaker_total: combinedGuess,
        correct: scored.correct,
        graded: scored.graded,
        marginDiff: marginDiff(marginGuess, scores, results),
        diff: tiebreakerDiff(combinedGuess, scores),
      };
    });
    list.sort(function (a, b) {
      if (b.correct !== a.correct) return b.correct - a.correct;
      if (a.marginDiff != null && b.marginDiff != null && a.marginDiff !== b.marginDiff) return a.marginDiff - b.marginDiff;
      if (a.marginDiff != null && b.marginDiff == null) return -1;
      if (a.marginDiff == null && b.marginDiff != null) return 1;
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

  const BOARD_CODE_ALPHABET = '23456789abcdefghjkmnpqrstuvwxyz';

  function randomBoardCode(length) {
    const size = length || 6;
    let out = '';
    for (let i = 0; i < size; i++) {
      out += BOARD_CODE_ALPHABET.charAt(Math.floor(Math.random() * BOARD_CODE_ALPHABET.length));
    }
    return out;
  }

  function isBoardAssetName(value) {
    return /\.(css|js|png|svg|jpe?g|webp|gif|ico|html|map|txt|woff2?)$/i.test(String(value || ''));
  }

  function parseSlugFromLocation(loc) {
    const path = (loc && loc.pathname) || '';
    const search = (loc && loc.search) || '';
    const params = new URLSearchParams(search);
    const match = path.match(/\/squares\/([^/?#]+)/i);
    if (match) {
      const slug = decodeURIComponent(match[1]).trim();
      if (slug && slug !== 'index.html' && !isBoardAssetName(slug)) return slug;
    }
    const querySlug = (params.get('slug') || params.get('b') || '').trim();
    return querySlug;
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
    return 'Row ' + (Number(row) + 1) + ', Column ' + (Number(col) + 1);
  }

  function conflictMessage(taken) {
    const list = (taken || []).map(function (item) {
      return coordLabel(item.row, item.col);
    });
    if (!list.length) return 'A square was just claimed — board refreshed';
    if (list.length === 1) return list[0] + ' was just claimed — board refreshed';
    return list.join(' · ') + ' were just claimed — board refreshed';
  }

  function remainingAllowance(maxSquares, alreadyClaimed) {
    if (maxSquares == null || maxSquares === '' || Number(maxSquares) <= 0) return Infinity;
    return Math.max(0, Number(maxSquares) - Number(alreadyClaimed || 0));
  }

  function quarterPayouts(opts) {
    const scores = (opts && opts.scores) || {};
    const cells = (opts && opts.cells) || [];
    const reverse = Boolean(opts && opts.reverseEnabled);
    const unsold = (opts && opts.unsoldRule) === 'host_keeps' ? 'host_keeps' : 'rollover';
    const size = normalizeBoardSize(opts && opts.boardSize);
    const topDigits = opts && opts.topDigits;
    const leftDigits = opts && opts.leftDigits;
    let carry = 0;
    const rows = [];

    QUARTERS.forEach(function (key, index) {
      const score = scores[key];
      const base = 0.25;
      const pot = base + carry;
      if (!score || !Number.isFinite(Number(score.top)) || !Number.isFinite(Number(score.left))) {
        rows.push({
          key: key,
          label: quarterLabel(key),
          pending: true,
          pot: pot,
          rolledIn: carry,
          awards: [],
          note: key === 'final' ? 'Final includes overtime' : '',
        });
        return;
      }
      carry = 0;
      if (!digitsCoverZeroToNine(topDigits) || !digitsCoverZeroToNine(leftDigits)) {
        rows.push({
          key: key,
          label: quarterLabel(key),
          pending: false,
          pot: pot,
          rolledIn: 0,
          awards: [],
          rolledOut: 0,
          note: 'Randomize digits to pick a winner',
        });
        return;
      }
      const normal = quarterWinner(score.top, score.left, topDigits, leftDigits, size);
      const reverseCell = reverse ? reverseWinner(score.top, score.left, topDigits, leftDigits, size) : null;
      const combined = reverse && sameCell(normal, reverseCell);
      const awards = [];
      function pushAward(kind, cell, share) {
        const claimed = cell ? cellClaimed(cells, cell.row, cell.col) : false;
        awards.push({
          kind: kind,
          cell: cell,
          share: share,
          claimed: claimed,
        });
      }
      if (!reverse) {
        pushAward('normal', normal, pot);
      } else if (combined) {
        pushAward('both', normal, pot);
      } else {
        pushAward('normal', normal, pot * 0.75);
        pushAward('reverse', reverseCell, pot * 0.25);
      }

      let rolled = 0;
      awards.forEach(function (award) {
        if (award.claimed) {
          award.status = award.kind === 'both' ? 'Normal + Reverse' : (award.kind === 'reverse' ? 'Reverse' : 'Normal');
          return;
        }
        if (unsold === 'host_keeps' || key === 'final') {
          award.status = 'Unclaimed — host keeps';
          return;
        }
        award.status = 'Unclaimed — rolls over';
        rolled += award.share;
      });
      if (unsold === 'rollover' && key !== 'final') carry = rolled;
      rows.push({
        key: key,
        label: quarterLabel(key),
        pending: false,
        pot: pot,
        rolledIn: pot - base,
        awards: awards,
        rolledOut: rolled,
        note: key === 'final' ? 'Final includes overtime' : '',
      });
    });
    return rows;
  }

  function rulesBarText(board) {
    const size = normalizeBoardSize(board && board.board_size);
    const bits = [size + ' sq'];
    if (board && board.reverse_enabled) bits.push('Reverse: On (75/25)');
    bits.push(board && board.unsold_rule === 'host_keeps' ? 'Unsold: Host keeps' : 'Unsold: Rollover');
    bits.push('Final includes overtime');
    return bits.join(' · ');
  }

  function propAnswerLabel(id, actual) {
    if (id === 'bold_halftime_call' && String(actual || '') === 'graded') return 'Host graded';
    if (actual == null || actual === '') return '';
    return String(actual);
  }

  function boardStatusKind(board) {
    const scores = (board && board.scores) || {};
    if ((board && board.status === 'final') || scores.final) return 'final';
    if (scores.q1 || scores.half || scores.q3) return 'live';
    if (board && board.status && board.status !== 'open') return 'locked';
    return 'open';
  }

  function boardHasDigits(board) {
    return digitsCoverZeroToNine(board && board.top_digits) && digitsCoverZeroToNine(board && board.left_digits);
  }

  function boardStatusLabel(board) {
    const kind = boardStatusKind(board);
    if (kind === 'final') return 'Final';
    if (kind === 'live') return '● Live';
    if (kind === 'locked') return boardHasDigits(board) ? 'Digits locked' : 'Claims frozen';
    return 'Open for claims';
  }

  function claimPanelKind(opts) {
    const isHost = Boolean(opts && opts.isHost);
    const status = (opts && opts.status) || 'open';
    if (status !== 'open') return 'frozen';
    if (isHost) return opts.hostCell ? 'host-edit' : 'host-idle';
    if (opts && opts.mineSelected) return 'guest-release';
    return 'guest-claim';
  }

  /**
   * Guest tap on a board square. Tapping an open square leaves release mode
   * so a pending claim can be confirmed or cleared. Tapping a claimed square
   * the guest owns returns to release mode and drops any pending selection.
   */
  function applyGuestSquareTap(current, tap) {
    const selected = ((current && current.selected) || []).map(function (item) {
      return { row: item.row, col: item.col };
    });
    if (tap && tap.mine) {
      return { releaseCell: { row: tap.row, col: tap.col }, selected: [] };
    }
    if (tap && tap.claimed) {
      return {
        releaseCell: current && current.releaseCell ? { row: current.releaseCell.row, col: current.releaseCell.col } : null,
        selected: selected,
      };
    }
    const nextSelected = selected.filter(function (item) {
      return !(item.row === tap.row && item.col === tap.col);
    });
    if (nextSelected.length === selected.length) {
      nextSelected.push({ row: tap.row, col: tap.col });
    }
    return { releaseCell: null, selected: nextSelected };
  }

  const api = {
    PROP_IDS: PROP_IDS,
    NUMBER_PROP_IDS: NUMBER_PROP_IDS,
    TEXT_PROP_IDS: TEXT_PROP_IDS,
    QUARTERS: QUARTERS,
    QUARTER_LABELS: QUARTER_LABELS,
    BOARD_SIZES: BOARD_SIZES,
    normalizeBoardSize: normalizeBoardSize,
    boardDims: boardDims,
    axisCellIndex: axisCellIndex,
    axisCellDigits: axisCellDigits,
    axisHeaderLabel: axisHeaderLabel,
    digitsCoverZeroToNine: digitsCoverZeroToNine,
    reverseWinner: reverseWinner,
    sameCell: sameCell,
    quarterLabel: quarterLabel,
    quarterPayouts: quarterPayouts,
    rulesBarText: rulesBarText,
    propAnswerLabel: propAnswerLabel,
    boardStatusKind: boardStatusKind,
    boardHasDigits: boardHasDigits,
    boardStatusLabel: boardStatusLabel,
    cellDigitPairs: cellDigitPairs,
    lastDigit: lastDigit,
    quarterWinner: quarterWinner,
    digitPairLabel: digitPairLabel,
    cellDigitPair: cellDigitPair,
    deriveInitials: deriveInitials,
    normalizeInitials: normalizeInitials,
    isPlaceholderGuestName: isPlaceholderGuestName,
    isGuestIdentityConfirmed: isGuestIdentityConfirmed,
    applyGuestIdentity: applyGuestIdentity,
    claimedCount: claimedCount,
    guestCells: guestCells,
    validateClaim: validateClaim,
    scoreProps: scoreProps,
    combinedFinal: combinedFinal,
    winningMargin: winningMargin,
    tiebreakerDiff: tiebreakerDiff,
    marginDiff: marginDiff,
    closestGuessTokens: closestGuessTokens,
    rankPropEntries: rankPropEntries,
    latestScoredQuarter: latestScoredQuarter,
    fisherYates: fisherYates,
    boardEtag: boardEtag,
    BOARD_CODE_ALPHABET: BOARD_CODE_ALPHABET,
    randomBoardCode: randomBoardCode,
    parseSlugFromLocation: parseSlugFromLocation,
    sharePath: sharePath,
    isValidEmail: isValidEmail,
    claimPanelKind: claimPanelKind,
    applyGuestSquareTap: applyGuestSquareTap,
    coordLabel: coordLabel,
    conflictMessage: conflictMessage,
    remainingAllowance: remainingAllowance,
    periodTag: periodTag,
    rankOrdinal: rankOrdinal,
    holdSquaresCopy: holdSquaresCopy,
    claimLimitCopy: claimLimitCopy,
  };

  root.SquaresLogic = api;
  if (typeof module !== 'undefined' && module.exports) {
    module.exports = api;
  }
})(typeof globalThis !== 'undefined' ? globalThis : this);
