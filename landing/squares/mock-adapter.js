/**
 * Preview sandbox backend. Same interface as SupabaseSquaresApi.
 * State lives in localStorage so a second tab can act as the other role.
 */
(function (root) {
  const STORE_KEY = 'booki_squares_sandbox_v1';
  const AUTH_KEY = 'booki_squares_sandbox_auth';
  const HOST_AUTH_KEY = 'booki_squares_sandbox_host_auth';
  const Logic = root.SquaresLogic;
  const SAMPLE_OFFICIAL = {
    coin_toss: 'heads',
    coin_toss_winner: 'team_top',
    anthem_length: 'over_2',
    first_score_type: 'touchdown',
    first_scoring_team: 'team_top',
    first_td_type: 'passing',
    longest_td: 'under_39_5',
    turnover_first_half: 'yes',
    missed_kick: 'no',
    fourth_down_first_half: 'no',
    lead_changes: '3_or_fewer',
    overtime: 'no',
    exact_combined_final: '45',
    surprise_guest: 'yes',
    outfit_changes: '3_or_more',
    first_song_energy: 'upbeat',
    bold_halftime_call: 'graded',
    mvp_position: 'qb',
    gatorade_color: 'orange',
    exact_winning_margin: '3',
  };

  function nowIso() { return new Date().toISOString(); }

  function emptyState() {
    return {
      boards: {},
      official: Object.assign({}, SAMPLE_OFFICIAL),
      liveScore: {
        event_name: 'Super Bowl LXI',
        suggested_scores: {
          q1: { top: 7, left: 3 },
          half: { top: 14, left: 10 },
          q3: { top: 17, left: 13 },
          final: { top: 24, left: 21 },
        },
      },
      forceConflict: false,
    };
  }

  function load() {
    try {
      const raw = localStorage.getItem(STORE_KEY);
      if (!raw) return emptyState();
      const parsed = JSON.parse(raw);
      const state = Object.assign(emptyState(), parsed);
      if (!state.official || !Object.keys(state.official).length) {
        state.official = Object.assign({}, SAMPLE_OFFICIAL);
      }
      Object.keys(state.boards || {}).forEach(function (slug) {
        const board = state.boards[slug];
        board.board_size = Logic.normalizeBoardSize(board.board_size);
        board.reverse_enabled = Boolean(board.reverse_enabled);
        board.unsold_rule = board.unsold_rule === 'host_keeps' ? 'host_keeps' : 'rollover';
      });
      return state;
    } catch (e) {
      return emptyState();
    }
  }

  function save(state) {
    localStorage.setItem(STORE_KEY, JSON.stringify(state));
  }

  function loadAuth() {
    try {
      return JSON.parse(localStorage.getItem(AUTH_KEY) || 'null');
    } catch (e) {
      return null;
    }
  }

  function saveAuth(session) {
    if (!session) localStorage.removeItem(AUTH_KEY);
    else localStorage.setItem(AUTH_KEY, JSON.stringify(session));
  }

  function uid() {
    if (root.crypto && crypto.randomUUID) return crypto.randomUUID();
    return 'guest-' + Math.random().toString(16).slice(2) + Date.now();
  }

  function makeCells(boardSize) {
    const dims = Logic.boardDims(boardSize);
    const cells = [];
    for (let r = 0; r < dims.rows; r++) {
      for (let c = 0; c < dims.cols; c++) {
        cells.push({
          row_idx: r, col_idx: c, guest_token: null, guest_name: null,
          guest_initials: null, claimed_at: null,
        });
      }
    }
    return cells;
  }

  function bump(board) {
    board.version = Number(board.version || 1) + 1;
    board.updated_at = nowIso();
  }

  function publicBoard(board, isHost) {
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
      board_size: Logic.normalizeBoardSize(board.board_size),
      reverse_enabled: Boolean(board.reverse_enabled),
      unsold_rule: board.unsold_rule === 'host_keeps' ? 'host_keeps' : 'rollover',
      status: board.status,
      top_digits: board.top_digits,
      left_digits: board.left_digits,
      locked_at: board.locked_at,
      props_locked_at: board.props_locked_at,
      scores: board.scores || {},
      prop_results: board.prop_results || {},
      prop_manual_overrides: isHost ? (board.prop_manual_overrides || {}) : undefined,
      version: board.version,
      created_at: board.created_at,
      updated_at: board.updated_at,
      is_host: isHost,
    };
  }

  function etagFor(board, guestToken, isHost, hostId) {
    const scope = isHost ? ('host:' + hostId) : (guestToken ? ('guest:' + guestToken) : 'public');
    return Logic.boardEtag(board.version, board.props_locked_at, scope);
  }

  function MockSquaresAdapter() {}

  MockSquaresAdapter.prototype.kind = 'mock';

  MockSquaresAdapter.prototype.getSession = async function () {
    return loadAuth();
  };

  MockSquaresAdapter.prototype.signUp = async function (opts) {
    const session = {
      pending: true,
      user: {
        id: uid(),
        email: opts.email,
        user_metadata: { display_name: opts.displayName },
      },
      access_token: 'sandbox-' + uid(),
    };
    saveAuth(session);
    return { data: { session: null, user: session.user }, error: null, sandboxPending: true };
  };

  MockSquaresAdapter.prototype.confirmSandboxEmail = async function () {
    const session = loadAuth();
    if (!session) return { data: { session: null }, error: { message: 'No pending signup' } };
    session.pending = false;
    saveAuth(session);
    return { data: { session: session }, error: null };
  };

  MockSquaresAdapter.prototype.signIn = async function (opts) {
    const existing = loadAuth();
    const session = {
      pending: false,
      user: {
        id: (existing && existing.user && existing.user.id) || uid(),
        email: opts.email,
        user_metadata: { display_name: (existing && existing.user && existing.user.user_metadata && existing.user.user_metadata.display_name) || opts.displayName || opts.email.split('@')[0] },
      },
      access_token: 'sandbox-' + uid(),
    };
    saveAuth(session);
    return { data: { session: session }, error: null };
  };

  MockSquaresAdapter.prototype.clearSession = async function () {
    saveAuth(null);
    return { error: null };
  };

  MockSquaresAdapter.prototype.stashHostSession = async function () {
    const session = loadAuth();
    if (session && !session.pending) {
      localStorage.setItem(HOST_AUTH_KEY, JSON.stringify(session));
    }
    return { error: null };
  };

  MockSquaresAdapter.prototype.restoreHostSession = async function () {
    try {
      const saved = JSON.parse(localStorage.getItem(HOST_AUTH_KEY) || 'null');
      if (saved && saved.user && saved.user.id) {
        saveAuth(saved);
        return { data: { session: saved }, error: null };
      }
    } catch (e) { /* ignore */ }
    return { data: { session: null }, error: { message: 'No saved host session' } };
  };

  MockSquaresAdapter.prototype.resend = async function () {
    return { error: null };
  };

  MockSquaresAdapter.prototype.getBoard = async function (slug, opts) {
    opts = opts || {};
    const state = load();
    const board = state.boards[slug];
    if (!board) return { status: 404, data: { error: 'not_found' } };
    const session = loadAuth();
    const hostId = session && !session.pending ? session.user.id : null;
    const isHost = Boolean(hostId && hostId === board.host_user_id);
    const guestToken = opts.guestToken || '';
    const etag = etagFor(board, guestToken, isHost, hostId);
    if (opts.etag && opts.etag === etag) return { status: 304, etag: etag, data: null };

    const cells = board.cells.map(function (cell) {
      return {
        row_idx: cell.row_idx,
        col_idx: cell.col_idx,
        guest_name: cell.guest_name,
        guest_initials: cell.guest_initials,
        claimed: Boolean(cell.guest_token),
        mine: Boolean(guestToken && cell.guest_token === guestToken),
        claimed_at: cell.claimed_at,
      };
    });
    const payload = { board: publicBoard(board, isHost), cells: cells };
    if (board.include_party_props) {
      const entries = board.prop_entries || [];
      payload.prop_entries_count = entries.length;
      if (board.props_locked_at) {
        payload.prop_entries = entries.map(function (entry) {
          return {
            guest_token: entry.guest_token,
            guest_name: entry.guest_name,
            picks: entry.picks,
            tiebreaker_total: entry.tiebreaker_total,
            submitted_at: entry.submitted_at,
            mine: Boolean(guestToken && entry.guest_token === guestToken),
          };
        });
      } else if (guestToken) {
        const mine = entries.find(function (e) { return e.guest_token === guestToken; });
        payload.prop_entry = mine ? {
          guest_name: mine.guest_name,
          picks: mine.picks,
          tiebreaker_total: mine.tiebreaker_total,
        } : null;
      }
    }
    return { status: 200, etag: etag, data: payload };
  };

  MockSquaresAdapter.prototype.getMyBoards = async function () {
    const session = loadAuth();
    if (!session || session.pending) return { status: 401, data: { error: 'unauthorized' } };
    const state = load();
    const boards = Object.keys(state.boards).map(function (slug) {
      return state.boards[slug];
    }).filter(function (board) {
      return board.host_user_id === session.user.id;
    }).map(function (board) {
      return {
        id: board.id,
        slug: board.slug,
        title: board.title,
        status: board.status,
        host_display_name: board.host_display_name,
        created_at: board.created_at,
        board_size: Logic.normalizeBoardSize(board.board_size),
        claimed_count: Logic.claimedCount(board.cells.map(function (c) {
          return { guest_token: c.guest_token };
        })),
      };
    });
    return { status: 200, data: { boards: boards } };
  };

  MockSquaresAdapter.prototype.createBoard = async function (body) {
    const session = loadAuth();
    if (!session || session.pending) return { status: 401, data: { error: 'unauthorized' } };
    const state = load();
    let slug = '';
    for (let attempt = 0; attempt < 12; attempt++) {
      const candidate = Logic.randomBoardCode();
      if (!state.boards[candidate]) {
        slug = candidate;
        break;
      }
    }
    if (!slug) return { status: 500, data: { error: 'slug_exhausted' } };
    const board = {
      id: uid(),
      slug: slug,
      host_user_id: session.user.id,
      host_display_name: body.host_display_name || session.user.user_metadata.display_name || 'Host',
      title: body.title || 'Super Bowl LXI Party',
      team_top: body.team_top || 'AFC Champ',
      team_left: body.team_left || 'NFC Champ',
      group_note: body.group_note || null,
      max_squares_per_guest: body.max_squares_per_guest || null,
      include_party_props: body.include_party_props !== false,
      board_size: Logic.normalizeBoardSize(body.board_size),
      reverse_enabled: body.reverse_enabled === true,
      unsold_rule: body.unsold_rule === 'host_keeps' ? 'host_keeps' : 'rollover',
      status: 'open',
      top_digits: null,
      left_digits: null,
      locked_at: null,
      props_locked_at: null,
      scores: {},
      prop_results: {},
      prop_manual_overrides: {},
      version: 1,
      created_at: nowIso(),
      updated_at: nowIso(),
      cells: makeCells(body.board_size),
      prop_entries: [],
    };
    state.boards[slug] = board;
    save(state);
    return { status: 201, data: { board: publicBoard(board, true), slug: slug } };
  };

  MockSquaresAdapter.prototype.claim = async function (slug, body) {
    const state = load();
    const board = state.boards[slug];
    if (!board) return { status: 404, data: { error: 'not_found' } };
    if (state.forceConflict) {
      state.forceConflict = false;
      const first = (body.cells && body.cells[0]) || { row: 0, col: 0 };
      const stolen = board.cells.find(function (c) { return c.row_idx === first.row && c.col_idx === first.col; });
      if (stolen && !stolen.guest_token) {
        stolen.guest_token = 'conflict-bot';
        stolen.guest_name = 'Alex';
        stolen.guest_initials = 'ALE';
        stolen.claimed_at = nowIso();
        bump(board);
      }
      save(state);
      return {
        status: 409,
        data: {
          error: 'conflict',
          row: first.row,
          col: first.col,
          taken: [{ row: first.row, col: first.col }],
          message: Logic.conflictMessage([{ row: first.row, col: first.col }]),
        },
      };
    }
    const check = Logic.validateClaim({
      cells: board.cells,
      wanted: body.cells,
      guestToken: body.guest_token,
      maxSquaresPerGuest: board.max_squares_per_guest,
      status: board.status,
      boardSize: board.board_size,
    });
    if (!check.ok) {
      return { status: check.status || 400, data: check };
    }
    body.cells.forEach(function (item) {
      const cell = board.cells.find(function (c) { return c.row_idx === item.row && c.col_idx === item.col; });
      if (!cell) return;
      cell.guest_token = body.guest_token;
      cell.guest_name = body.guest_name;
      cell.guest_initials = body.guest_initials;
      cell.claimed_at = cell.claimed_at || nowIso();
    });
    bump(board);
    save(state);
    return { status: 200, data: { ok: true, version: board.version } };
  };

  MockSquaresAdapter.prototype.unclaim = async function (slug, body) {
    const state = load();
    const board = state.boards[slug];
    if (!board) return { status: 404, data: { error: 'not_found' } };
    if (board.status !== 'open') return { status: 409, data: { error: 'locked' } };
    const cell = board.cells.find(function (c) { return c.row_idx === body.row && c.col_idx === body.col; });
    if (!cell || cell.guest_token !== body.guest_token) return { status: 400, data: { error: 'not_owner' } };
    cell.guest_token = null;
    cell.guest_name = null;
    cell.guest_initials = null;
    cell.claimed_at = null;
    bump(board);
    save(state);
    return { status: 200, data: { ok: true, version: board.version } };
  };

  function requireHost(board) {
    const session = loadAuth();
    if (!session || session.pending) return { status: 401, data: { error: 'unauthorized' } };
    if (!board) return { status: 404, data: { error: 'not_found' } };
    if (board.host_user_id !== session.user.id) return { status: 403, data: { error: 'forbidden' } };
    return null;
  }

  MockSquaresAdapter.prototype.hostCell = async function (slug, body) {
    const state = load();
    const board = state.boards[slug];
    const denied = requireHost(board);
    if (denied) return denied;
    if (board.status !== 'open') return { status: 409, data: { error: 'locked' } };
    const cell = board.cells.find(function (c) { return c.row_idx === body.row && c.col_idx === body.col; });
    if (!cell) return { status: 400, data: { error: 'coords' } };
    if (body.action === 'clear') {
      cell.guest_token = null;
      cell.guest_name = null;
      cell.guest_initials = null;
      cell.claimed_at = null;
    } else {
      cell.guest_token = cell.guest_token || ('host-edit-' + uid());
      cell.guest_name = body.guest_name;
      cell.guest_initials = body.guest_initials;
      cell.claimed_at = nowIso();
    }
    bump(board);
    save(state);
    return { status: 200, data: { ok: true, version: board.version } };
  };

  MockSquaresAdapter.prototype.hostLock = async function (slug, body) {
    const state = load();
    const board = state.boards[slug];
    const denied = requireHost(board);
    if (denied) return denied;
    const randomize = Boolean(body && body.randomize);
    const hasDigits = Logic.boardHasDigits(board);
    if (board.status === 'open') {
      board.status = 'locked';
      board.locked_at = nowIso();
      if (randomize) {
        board.top_digits = Logic.fisherYates([0, 1, 2, 3, 4, 5, 6, 7, 8, 9]);
        board.left_digits = Logic.fisherYates([0, 1, 2, 3, 4, 5, 6, 7, 8, 9]);
      }
    } else if (randomize && !hasDigits) {
      board.top_digits = Logic.fisherYates([0, 1, 2, 3, 4, 5, 6, 7, 8, 9]);
      board.left_digits = Logic.fisherYates([0, 1, 2, 3, 4, 5, 6, 7, 8, 9]);
    } else {
      return { status: 409, data: { error: 'already_locked' } };
    }
    bump(board);
    save(state);
    return { status: 200, data: { ok: true, version: board.version, top_digits: board.top_digits, left_digits: board.left_digits } };
  };

  MockSquaresAdapter.prototype.hostSettings = async function (slug, body) {
    const state = load();
    const board = state.boards[slug];
    const denied = requireHost(board);
    if (denied) return denied;
    if (body && body.board_size != null && Logic.normalizeBoardSize(body.board_size) !== Logic.normalizeBoardSize(board.board_size)) {
      return { status: 409, data: { error: 'board_size_locked' } };
    }
    if (board.status !== 'open' && ((body && body.reverse_enabled != null) || (body && body.unsold_rule != null))) {
      return { status: 409, data: { error: 'locked', message: 'Payout rules stay as set when the board locked.' } };
    }
    if (body && body.reverse_enabled != null) board.reverse_enabled = body.reverse_enabled === true;
    if (body && body.unsold_rule != null) board.unsold_rule = body.unsold_rule === 'host_keeps' ? 'host_keeps' : 'rollover';
    bump(board);
    save(state);
    return { status: 200, data: { ok: true, board: publicBoard(board, true) } };
  };

  MockSquaresAdapter.prototype.hostScores = async function (slug, body) {
    const state = load();
    const board = state.boards[slug];
    const denied = requireHost(board);
    if (denied) return denied;
    board.scores = Object.assign({}, board.scores, body.scores || body);
    if (board.scores.final) board.status = 'final';
    else if (board.status === 'final') board.status = 'locked';
    bump(board);
    save(state);
    return { status: 200, data: { ok: true, version: board.version, scores: board.scores, status: board.status } };
  };

  MockSquaresAdapter.prototype.hostSyncScore = async function (slug) {
    const state = load();
    const board = state.boards[slug];
    const denied = requireHost(board);
    if (denied) return denied;
    return { status: 200, data: { ok: true, suggested_scores: state.liveScore.suggested_scores, event_name: state.liveScore.event_name } };
  };

  MockSquaresAdapter.prototype.updateGuestIdentity = async function (slug, body) {
    const state = load();
    const board = state.boards[slug];
    if (!board) return { status: 404, data: { error: 'not_found' } };
    const guestToken = String((body && body.guest_token) || '').trim();
    const guestName = String((body && body.guest_name) || '').trim().slice(0, 40);
    const initials = Logic.normalizeInitials(body && body.guest_initials);
    if (!guestToken || guestToken.length < 8) return { status: 400, data: { error: 'guest_token' } };
    if (!guestName) return { status: 400, data: { error: 'guest_name' } };
    if (initials.length < 2) return { status: 400, data: { error: 'guest_initials' } };
    const updated = Logic.applyGuestIdentity(board, guestToken, guestName, initials);
    bump(board);
    save(state);
    return {
      status: 200,
      data: {
        ok: true,
        version: board.version,
        cells_updated: updated.cellsUpdated,
        props_updated: updated.propsUpdated,
      },
    };
  };

  MockSquaresAdapter.prototype.submitProps = async function (slug, body) {
    const state = load();
    const board = state.boards[slug];
    if (!board) return { status: 404, data: { error: 'not_found' } };
    if (board.props_locked_at) return { status: 409, data: { error: 'props_locked' } };
    board.prop_entries = board.prop_entries || [];
    const idx = board.prop_entries.findIndex(function (e) { return e.guest_token === body.guest_token; });
    const row = {
      guest_token: body.guest_token,
      guest_name: body.guest_name,
      picks: body.picks || {},
      tiebreaker_total: body.picks && body.picks.exact_combined_final != null && body.picks.exact_combined_final !== ''
        ? Number(body.picks.exact_combined_final)
        : (body.tiebreaker_total == null || body.tiebreaker_total === '' ? null : Number(body.tiebreaker_total)),
      submitted_at: nowIso(),
    };
    if (idx >= 0) board.prop_entries[idx] = row;
    else board.prop_entries.push(row);
    bump(board);
    save(state);
    return { status: 200, data: { ok: true, version: board.version } };
  };

  MockSquaresAdapter.prototype.hostPropsLock = async function (slug) {
    const state = load();
    const board = state.boards[slug];
    const denied = requireHost(board);
    if (denied) return denied;
    board.props_locked_at = board.props_locked_at || nowIso();
    bump(board);
    save(state);
    return { status: 200, data: { ok: true, version: board.version } };
  };

  MockSquaresAdapter.prototype.hostPropsGrade = async function (slug, body) {
    const state = load();
    const board = state.boards[slug];
    const denied = requireHost(board);
    if (denied) return denied;
    board.prop_results = board.prop_results || {};
    board.prop_manual_overrides = board.prop_manual_overrides || {};
    if (body.award_guest_token) {
      const awards = Object.assign({}, board.prop_results.bold_halftime_awards || {});
      if (body.awarded === false) delete awards[body.award_guest_token];
      else awards[body.award_guest_token] = true;
      board.prop_results.bold_halftime_awards = awards;
      board.prop_results.bold_halftime_call = 'graded';
      board.prop_manual_overrides.bold_halftime_call = 'graded';
    } else if (body.clear) {
      delete board.prop_results[body.prop_id];
      delete board.prop_manual_overrides[body.prop_id];
      if (body.prop_id === 'bold_halftime_call') delete board.prop_results.bold_halftime_awards;
    } else {
      board.prop_results[body.prop_id] = body.value;
      board.prop_manual_overrides[body.prop_id] = body.value;
    }
    if (!board.props_locked_at) board.props_locked_at = nowIso();
    bump(board);
    save(state);
    return { status: 200, data: { ok: true, version: board.version, prop_results: board.prop_results } };
  };

  MockSquaresAdapter.prototype.hostPropsSyncOfficial = async function (slug) {
    const state = load();
    const board = state.boards[slug];
    const denied = requireHost(board);
    if (denied) return denied;
    const official = state.official || {};
    const overrides = board.prop_manual_overrides || {};
    board.prop_results = board.prop_results || {};
    Object.keys(official).forEach(function (id) {
      if (overrides[id]) return;
      board.prop_results[id] = official[id];
    });
    if (!board.props_locked_at) board.props_locked_at = nowIso();
    bump(board);
    save(state);
    return { status: 200, data: { ok: true, version: board.version, prop_results: board.prop_results } };
  };

  MockSquaresAdapter.prototype.seedSampleParty = async function (slug) {
    const state = load();
    let board = slug ? state.boards[slug] : null;
    if (!board) {
      const session = loadAuth();
      if (!session || session.pending) {
        await this.signIn({ email: 'host@example.com' });
      }
      const created = await this.createBoard({
        title: 'Super Bowl LXI Party',
        host_display_name: 'Tyler',
        team_top: 'AFC Champ',
        team_left: 'NFC Champ',
        group_note: 'Casual group',
        include_party_props: true,
      });
      slug = created.data.slug;
      board = load().boards[slug];
    }
    const names = ['Sarah M.', 'Alex', 'Jordan', 'Riley', 'Casey', 'Morgan', 'Quinn', 'Avery'];
    const fresh = load();
    board = fresh.boards[slug];
    let claimed = board.cells.filter(function (cell) { return cell.guest_token; }).length;
    let seedIndex = 0;
    const seedCap = Math.min(42, board.cells.length);
    for (let i = 0; i < board.cells.length && claimed < seedCap; i++) {
      const cell = board.cells[i];
      if (cell.guest_token) continue;
      const name = names[seedIndex % names.length];
      cell.guest_token = 'seed-' + seedIndex;
      cell.guest_name = name;
      cell.guest_initials = Logic.deriveInitials(name);
      cell.claimed_at = nowIso();
      claimed += 1;
      seedIndex += 1;
    }
    const seeded = [
      { guest_token: 'seed-0', guest_name: 'Sarah M.', picks: { coin_toss: 'heads', overtime: 'no', mvp_position: 'qb', exact_combined_final: '47', exact_winning_margin: '6', bold_halftime_call: 'Opening song is a surprise' }, tiebreaker_total: 47, submitted_at: nowIso() },
      { guest_token: 'seed-1', guest_name: 'Alex', picks: { coin_toss: 'tails', overtime: 'no', mvp_position: 'rb', exact_combined_final: '44', exact_winning_margin: '4', bold_halftime_call: 'Guest verse' }, tiebreaker_total: 44, submitted_at: nowIso() },
    ];
    const existingEntries = board.prop_entries || [];
    seeded.forEach(function (row) {
      if (!existingEntries.some(function (entry) { return entry.guest_token === row.guest_token; })) {
        existingEntries.push(row);
      }
    });
    board.prop_entries = existingEntries;
    fresh.official = Object.assign({}, SAMPLE_OFFICIAL, fresh.official || {});
    bump(board);
    save(fresh);
    return { slug: slug, claimed: claimed };
  };

  MockSquaresAdapter.prototype.forceNextConflict = function () {
    const state = load();
    state.forceConflict = true;
    save(state);
  };

  MockSquaresAdapter.prototype.applySandboxScores = async function (slug, scores, lockProps) {
    const state = load();
    const board = state.boards[slug];
    if (!board) return;
    if (!board.top_digits) {
      board.status = 'locked';
      board.locked_at = nowIso();
      board.top_digits = [7, 0, 1, 2, 3, 4, 5, 6, 8, 9];
      board.left_digits = [3, 4, 0, 1, 2, 5, 6, 7, 8, 9];
    }
    board.scores = scores || state.liveScore.suggested_scores;
    if (board.scores.final) board.status = 'final';
    if (lockProps) {
      board.props_locked_at = nowIso();
      board.prop_results = Object.assign({}, state.official);
    }
    bump(board);
    save(state);
  };

  MockSquaresAdapter.prototype.listSlugs = function () {
    return Object.keys(load().boards);
  };

  root.MockSquaresAdapter = MockSquaresAdapter;
  if (typeof module !== 'undefined' && module.exports) module.exports = MockSquaresAdapter;
})(typeof globalThis !== 'undefined' ? globalThis : this);
