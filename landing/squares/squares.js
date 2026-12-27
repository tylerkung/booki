/**
 * Super Bowl Squares Iteration 1 — functionality-first UI.
 * Visual tokens live in tokens.css so a later design pass can restyle
 * without rewriting this file.
 */
(function () {
  const Logic = window.SquaresLogic;
  const PropsTpl = window.SquaresPropsTemplate;
  const GUEST_KEY = 'booki_squares_guest';
  const DRAFT_KEY = 'booki_squares_pending_draft';
  const POLL_MS = 6000;

  const state = {
    runtime: null,
    session: null,
    view: 'create',
    slug: '',
    payload: null,
    etag: null,
    tab: 'squares',
    fit: true,
    spotlight: false,
    selected: [],
    guest: loadGuest(),
    sandboxOpen: false,
    draft: defaultDraft(),
    publishTab: 'signup',
    publishBusy: false,
    confirmEmail: '',
    publishEmail: '',
    publishPassword: '',
    publishError: '',
    sandboxGuestMode: localStorage.getItem('booki_squares_sandbox_guest_mode') === '1',
    myBoards: [],
    toast: '',
    pollTimer: null,
    reveal: false,
    sandboxHidden: false,
    propPicks: {},
    tiebreaker: '',
    scoreDraft: {},
    hostCell: null,
    checkoutOpen: false,
    releaseCell: null,
    identityEdit: false,
  };

  function defaultDraft() {
    return {
      title: 'Super Bowl LXI Party',
      team_top: 'AFC Champ',
      team_left: 'NFC Champ',
      group_note: '',
      max_squares_per_guest: null,
      include_party_props: true,
      host_display_name: '',
    };
  }

  function loadGuest() {
    try {
      const raw = JSON.parse(localStorage.getItem(GUEST_KEY) || 'null');
      if (raw && raw.token) return raw;
    } catch (e) { /* ignore */ }
    const guest = { token: uuid(), name: '', initials: '' };
    localStorage.setItem(GUEST_KEY, JSON.stringify(guest));
    return guest;
  }

  function saveGuest() {
    localStorage.setItem(GUEST_KEY, JSON.stringify(state.guest));
  }

  function uuid() {
    if (window.crypto && crypto.randomUUID) return crypto.randomUUID();
    return 'g-' + Math.random().toString(16).slice(2) + Date.now();
  }

  function escapeHtml(value) {
    return String(value == null ? '' : value)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  }

  function toast(message) {
    state.toast = message;
    renderLayer();
    setTimeout(function () {
      if (state.toast === message) {
        state.toast = '';
        renderLayer();
      }
    }, 2800);
  }

  function shareUrl(slug) {
    return window.location.origin + Logic.sharePath(slug);
  }

  async function copyText(text) {
    try {
      await navigator.clipboard.writeText(text);
      toast('Share link copied');
    } catch (e) {
      toast(text);
    }
  }

  function board() { return state.payload && state.payload.board; }
  function cells() { return (state.payload && state.payload.cells) || []; }
  function isHost() { return Boolean(board() && board().is_host); }

  function myClaimed() {
    return cells().filter(function (c) { return c.mine; });
  }

  function openCount() {
    return 100 - Logic.claimedCount(cells().map(function (c) {
      return { guest_token: c.claimed ? 'x' : null };
    }));
  }

  async function refreshBoard(opts) {
    opts = opts || {};
    if (!state.slug) return;
    const res = await state.runtime.api.getBoard(state.slug, {
      guestToken: state.guest.token,
      etag: opts.useEtag ? state.etag : null,
    });
    if (res.status === 304) return;
    if (res.status === 404) {
      state.payload = null;
      render();
      return;
    }
    if (res.status >= 400) {
      toast((res.data && (res.data.message || res.data.error)) || 'Could not load board');
      return;
    }
    state.etag = res.etag;
    state.payload = res.data;
    if (res.data && res.data.prop_entry) {
      state.propPicks = Object.assign({}, res.data.prop_entry.picks || {});
      state.tiebreaker = res.data.prop_entry.tiebreaker_total == null ? '' : String(res.data.prop_entry.tiebreaker_total);
    }
    render();
  }

  function startPoll() {
    stopPoll();
    state.pollTimer = setInterval(function () {
      if (document.hidden) return;
      if (state.view !== 'board' || !state.slug) return;
      refreshBoard({ useEtag: true }).catch(function () { /* keep last good paint */ });
    }, POLL_MS);
  }

  function stopPoll() {
    if (state.pollTimer) clearInterval(state.pollTimer);
    state.pollTimer = null;
  }

  async function boot() {
    state.runtime = await window.SquaresApiConfig.createSquaresRuntime();
    state.session = await state.runtime.auth.getSession();
    if (state.session && state.session.pending) state.session = null;
    if (state.runtime.sandbox && !state.session && localStorage.getItem('booki_squares_sandbox_host_auth')) {
      state.sandboxGuestMode = true;
    }

    const params = new URLSearchParams(window.location.search);
    state.slug = Logic.parseSlugFromLocation(window.location);

    if (params.get('resume_publish') === '1' || localStorage.getItem(DRAFT_KEY)) {
      await resumePublishIfReady();
    }

    if (state.slug) {
      state.view = 'board';
      await refreshBoard();
      startPoll();
    } else {
      state.view = 'create';
      render();
    }

    window.addEventListener('storage', function (event) {
      if (event.key === 'booki_squares_sandbox_v1' && state.view === 'board') {
        refreshBoard().catch(function () {});
      }
    });
    document.addEventListener('visibilitychange', function () {
      if (!document.hidden && state.view === 'board') refreshBoard({ useEtag: true });
    });
  }

  async function resumePublishIfReady() {
    const raw = localStorage.getItem(DRAFT_KEY);
    if (!raw) return;
    const session = await state.runtime.auth.getSession();
    if (!session || session.pending) return;
    let draft;
    try { draft = JSON.parse(raw); } catch (e) { return; }
    state.session = session;
    const display = draft.host_display_name
      || (session.user && session.user.user_metadata && (session.user.user_metadata.display_name || session.user.user_metadata.name))
      || 'Host';
    const created = await publishDraft(draft, display);
    if (created) {
      localStorage.removeItem(DRAFT_KEY);
      history.replaceState({}, '', Logic.sharePath(created));
      state.slug = created;
      state.view = 'board';
      await refreshBoard();
      copyText(shareUrl(created));
    }
  }

  async function publishDraft(draft, displayName) {
    const res = await state.runtime.api.createBoard({
      title: draft.title,
      team_top: draft.team_top,
      team_left: draft.team_left,
      group_note: draft.group_note,
      max_squares_per_guest: draft.max_squares_per_guest,
      include_party_props: draft.include_party_props,
      host_display_name: displayName,
    });
    if (res.status >= 400) {
      toast((res.data && res.data.error) || 'Could not publish');
      return null;
    }
    return res.data.slug;
  }

  function render() {
    renderHeader();
    const main = document.getElementById('sq-main');
    if (state.view === 'create') main.innerHTML = renderCreate();
    else if (state.view === 'board') main.innerHTML = renderBoard();
    else main.innerHTML = '';
    renderLayer();
  }

  function renderHeader() {
    const el = document.getElementById('sq-header-actions');
    const bits = [];
    if (state.view === 'board' && isHost()) bits.push('<span class="sq-chip sq-chip-host">Host Mode</span>');
    if (state.runtime && state.runtime.sandbox && !state.sandboxHidden) {
      bits.push('<button class="sq-btn sq-sandbox-toggle" data-act="sandbox-toggle">Sandbox</button>');
    }
    if (state.view === 'board') bits.push('<button class="sq-btn" data-act="share">Share Link</button>');
    bits.push('<button class="sq-btn" data-act="my-boards">My Boards</button>');
    el.innerHTML = bits.join('');
  }

  function renderCreate() {
    const d = state.draft;
    const max = d.max_squares_per_guest;
    return (
      '<section class="sq-hero">' +
        '<h1>Run Super Bowl Squares in 60 seconds</h1>' +
        '<p>Create a 10×10 board, drop the link in your group chat, and let everyone claim squares on their phone.</p>' +
      '</section>' +
      '<form class="sq-card sq-form" id="sq-create-form">' +
        field('Board Name', 'title', d.title) +
        '<div class="sq-row">' +
          field('Top / Away team', 'team_top', d.team_top) +
          field('Left / Home team', 'team_left', d.team_left) +
        '</div>' +
        '<label class="sq-label">Optional Group Note' +
          '<input name="group_note" maxlength="140" placeholder="$5/square — settle with host" value="' + escapeHtml(d.group_note) + '">' +
          '<span class="sq-help">Display only · Booki never handles money</span>' +
        '</label>' +
        '<div><div class="sq-help">Max Squares / Guest</div><div class="sq-pills" data-pills="max">' +
          pill('No limit', max == null) + pill('2', max === 2) + pill('5', max === 5) + pill('10', max === 10) +
        '</div></div>' +
        '<label class="sq-toggle"><span><strong>Include Party Props</strong><span class="sq-help">10 fun novelty picks — free for everyone at the party</span></span>' +
          '<input type="checkbox" name="include_party_props"' + (d.include_party_props ? ' checked' : '') + '>' +
        '</label>' +
        '<button class="sq-btn sq-btn-primary" type="submit">Create &amp; Get Share Link</button>' +
        '<p class="sq-sub">Guests join with just a name — no signup required.</p>' +
      '</form>'
    );
  }

  function field(label, name, value) {
    return '<label class="sq-label">' + escapeHtml(label) +
      '<input name="' + name + '" value="' + escapeHtml(value) + '"></label>';
  }

  function pill(label, on) {
    return '<button type="button" class="sq-pill' + (on ? ' is-on' : '') + '" data-max="' + escapeHtml(label) + '">' + escapeHtml(label) + '</button>';
  }

  function renderBoard() {
    if (!state.payload) {
      return '<div class="sq-card"><p>Board not found.</p><p><a href="/squares/">Create a board</a></p></div>';
    }
    const b = board();
    const claimed = 100 - openCount();
    const locked = b.status !== 'open';
    const latest = Logic.latestScoredQuarter(b.scores);
    const winner = latest && b.top_digits && b.scores[latest]
      ? Logic.quarterWinner(b.scores[latest].top, b.scores[latest].left, b.top_digits, b.left_digits)
      : null;

    let html = '<div class="sq-board-head">' +
      '<h1>' + escapeHtml(b.title) + '</h1>' +
      '<div class="sq-meta">Hosted by ' + escapeHtml(b.host_display_name) +
        (b.group_note ? ' · ' + escapeHtml(b.group_note) : '') + '</div>' +
      '<div class="sq-status">' +
        '<span class="sq-chip">' + openCount() + '/100 open</span>' +
        '<span class="sq-live">● Live</span>' +
        '<button class="sq-btn" data-act="fit">' + (state.fit ? 'Zoom' : 'Fit') + '</button>' +
        '<button class="sq-btn" data-act="spotlight">My Squares (' + myClaimed().length + ')</button>' +
        '<button class="sq-btn" data-act="share">Share Link</button>' +
      '</div></div>';

    if (b.include_party_props) {
      html += '<div class="sq-tabs">' +
        '<button class="sq-tab' + (state.tab === 'squares' ? ' is-on' : '') + '" data-tab="squares">Squares</button>' +
        '<button class="sq-tab' + (state.tab === 'props' ? ' is-on' : '') + '" data-tab="props">Props</button>' +
      '</div>';
    }

    if (state.tab === 'props' && b.include_party_props) {
      html += renderProps();
    } else {
      html += renderSquares(b, locked, winner, latest, claimed);
    }

    html += '<div class="sq-gateway">Running picks with your group next? Track lines, auto-grading, and balances free on Booki. ' +
      '<a href="/dashboard/?mode=signup">Try Booki Free →</a></div>';
    return html;
  }

  function renderSquares(b, locked, winner, latest, claimed) {
    let html = '';
    if (b.scores && (b.scores.q1 || b.scores.half || b.scores.q3 || b.scores.final)) {
      html += '<div class="sq-quarters">';
      [['q1', 'Q1'], ['half', 'Half'], ['q3', 'Q3'], ['final', 'Final']].forEach(function (pair) {
        const sc = b.scores[pair[0]];
        const win = sc && b.top_digits ? Logic.quarterWinner(sc.top, sc.left, b.top_digits, b.left_digits) : null;
        const cell = win ? cells().find(function (c) { return c.row_idx === win.row && c.col_idx === win.col; }) : null;
        html += '<div class="sq-q' + (latest === pair[0] ? ' is-on' : '') + '"><strong>' + pair[1] + '</strong>' +
          (sc ? (sc.top + '–' + sc.left) : '—') +
          '<div>' + (cell && cell.guest_initials ? escapeHtml(cell.guest_initials) : '—') + '</div></div>';
      });
      html += '</div>';
    }

    if (locked && b.top_digits && myClaimed().length) {
      html += '<div class="sq-pairs">';
      myClaimed().forEach(function (cell) {
        const pair = Logic.cellDigitPair(cell.row_idx, cell.col_idx, b.top_digits, b.left_digits, b.team_top, b.team_left);
        if (pair) html += '<span class="sq-pair">' + escapeHtml(pair.label) + '</span>';
      });
      html += '</div>';
    }

    if (b.locked_at) {
      html += '<p class="sq-help">Numbers locked ' + escapeHtml(formatLocal(b.locked_at)) + '</p>';
    }

    if (!isHost() && state.guest.name && state.guest.initials) {
      html += '<button type="button" class="sq-identity" data-act="edit-identity">Playing as ' +
        escapeHtml(state.guest.name) + ' (' + escapeHtml(state.guest.initials) + ') · Edit</button>';
    }
    html += '<div class="sq-desktop-split"><div>' + renderGrid(b, winner) + '</div>';
    html += '<aside class="sq-rail">' + renderClaimPanel() + '</aside></div>';

    if (isHost()) html += renderHostControls(b);
    if (b.status === 'final' || (b.scores && b.scores.final)) {
      html += '<div class="sq-card" style="margin-top:16px">' +
        '<p>Know someone who took a beating on the Super Bowl? Invite them to a group on Booki — track their picks and take their action all year.</p>' +
        '<a class="sq-btn sq-btn-primary" href="/dashboard/?mode=signup">Create Your Booki Group →</a></div>';
    }
    return html;
  }

  function formatLocal(iso) {
    try {
      return new Date(iso).toLocaleString(undefined, { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit', timeZoneName: 'short' });
    } catch (e) {
      return iso;
    }
  }

  function renderGrid(b, winner) {
    const locked = b.status !== 'open' && b.top_digits && b.left_digits;
    let html = '<div class="sq-grid-wrap ' + (state.fit ? 'is-fit' : 'is-zoom') + '"><div class="sq-axis-board">' +
      '<div class="sq-team-top">' + escapeHtml(b.team_top) + '</div>' +
      '<div class="sq-team-left"><span>' + escapeHtml(b.team_left) + '</span></div>' +
      '<div class="sq-grid">';
    html += '<div class="sq-axis sq-axis-corner"></div>';
    for (let c = 0; c < 10; c++) {
      const label = locked ? b.top_digits[c] : '?';
      const cross = winner && winner.col === c;
      html += '<div class="sq-axis sq-axis-top' + (cross ? ' is-cross' : '') + (state.reveal ? ' is-reveal' : '') + '">' + label + '</div>';
    }
    for (let r = 0; r < 10; r++) {
      const rowLabel = locked ? b.left_digits[r] : '?';
      const rowCross = winner && winner.row === r;
      html += '<div class="sq-axis sq-axis-left' + (rowCross ? ' is-cross' : '') + (state.reveal ? ' is-reveal' : '') + '">' + rowLabel + '</div>';
      for (let c = 0; c < 10; c++) {
        const cell = cells().find(function (item) { return item.row_idx === r && item.col_idx === c; }) || {};
        const selected = state.selected.some(function (s) { return s.row === r && s.col === c; });
        const dim = state.spotlight && cell.claimed && !cell.mine;
        const win = winner && winner.row === r && winner.col === c;
        const cross = winner && (winner.row === r || winner.col === c);
        html += '<button type="button" class="sq-cell' +
          (cell.claimed ? ' is-claimed' : '') +
          (cell.mine ? ' is-mine' : '') +
          (selected ? ' is-selected' : '') +
          (dim ? ' is-dim' : '') +
          (win ? ' is-win' : '') +
          (cross && !win ? ' is-cross' : '') +
          '" data-row="' + r + '" data-col="' + c + '">' +
          escapeHtml(cell.guest_initials || '') +
          (win ? ' ★' : '') +
          '</button>';
      }
    }
    html += '</div></div></div>';
    html += '<p class="sq-help">' + (locked ? 'Digits locked' : 'Numbers randomize on lock') + '</p>';
    return html;
  }

  function renderClaimPanel() {
    const b = board();
    if (!b) return '';
    const mineSelected = Boolean(state.releaseCell) || (state.selected.length === 1 && cells().some(function (c) {
      return c.row_idx === state.selected[0].row && c.col_idx === state.selected[0].col && c.mine;
    }));
    const kind = Logic.claimPanelKind({
      isHost: isHost(),
      status: b.status,
      hostCell: state.hostCell,
      mineSelected: mineSelected,
    });
    if (kind === 'host-edit') {
      const cell = cells().find(function (c) { return c.row_idx === state.hostCell.row && c.col_idx === state.hostCell.col; }) || {};
      return '<h2>Row ' + (state.hostCell.row + 1) + ' · Col ' + (state.hostCell.col + 1) + '</h2>' +
        '<p class="sq-help">Host Mode · edit or assign this square</p>' +
        '<label class="sq-label">Name<input class="sq-host-name" value="' + escapeHtml(cell.guest_name || '') + '"></label>' +
        '<label class="sq-label">Initials<input class="sq-host-initials" maxlength="3" value="' + escapeHtml(cell.guest_initials || '') + '"></label>' +
        '<div class="sq-host-bar"><button class="sq-btn sq-btn-primary" data-act="host-edit">Edit</button>' +
        '<button class="sq-btn sq-btn-danger" data-act="host-clear">Clear Square</button></div>';
    }
    if (kind === 'host-idle') {
      return '<p class="sq-help">Host Mode · tap a square to edit or assign</p>';
    }
    if (kind === 'frozen') {
      return '<p class="sq-help">Claims are frozen.</p>' +
        (myClaimed().length ? '<p>You hold ' + myClaimed().length + ' squares.</p>' : '');
    }
    if (kind === 'guest-release' && state.releaseCell) {
      return '<p>Your square · ' + Logic.coordLabel(state.releaseCell.row, state.releaseCell.col) + '</p>' +
        '<button class="sq-btn sq-btn-danger" data-act="release">Release Square</button>';
    }
    if (state.checkoutOpen || state.identityEdit) {
      return renderCheckoutSheet();
    }
    return '<p class="sq-help">Tap open squares to select them, then confirm from the checkout bar.</p>';
  }

  function guestReady() {
    return Boolean(state.guest.name && state.guest.initials && state.guest.initials.length >= 2);
  }

  function selectedCoordText() {
    return state.selected.map(function (item) {
      return Logic.coordLabel(item.row, item.col);
    }).join(', ');
  }

  function renderCheckoutSheet() {
    const n = state.selected.length;
    let html = '';
    if (state.identityEdit && !state.checkoutOpen) {
      html += '<h2>Edit your name</h2>';
    } else {
      html += '<h2>Confirm ' + n + ' square' + (n === 1 ? '' : 's') + '</h2>';
      html += '<p class="sq-help">' + escapeHtml(selectedCoordText()) + '</p>';
    }
    html += '<label class="sq-label">Name<input class="sq-guest-name" value="' + escapeHtml(state.guest.name) + '"></label>' +
      '<label class="sq-label">Initials<input class="sq-guest-initials" maxlength="3" value="' + escapeHtml(state.guest.initials) + '"></label>';
    if (state.identityEdit && !state.checkoutOpen) {
      html += '<button class="sq-btn sq-btn-primary" data-act="save-identity">Save</button>';
    } else {
      html += '<button class="sq-btn sq-btn-primary" data-act="claim">Confirm ' + n + ' Square' + (n === 1 ? '' : 's') + '</button>';
    }
    return html;
  }

  function checkoutLabel() {
    const n = state.selected.length;
    if (guestReady()) return 'Confirm ' + n + ' Square' + (n === 1 ? '' : 's');
    return 'Continue (' + n + ')';
  }

  function checkoutSummary() {
    const n = state.selected.length;
    let text = n + ' square' + (n === 1 ? '' : 's') + ' selected';
    const amount = board() ? Logic.parsePerSquareAmount(board().group_note) : null;
    if (amount != null) text += ' · $' + (amount * n);
    return text;
  }

  function renderHostControls(b) {
    let html = '<div class="sq-card" style="margin-top:16px"><h2>Host controls</h2><div class="sq-host-bar">';
    if (b.status === 'open') {
      html += '<button class="sq-btn" data-act="lock-only">Lock Only</button>';
      html += '<button class="sq-btn sq-btn-primary" data-act="lock-rand">Lock &amp; Randomize 0–9</button>';
      html += '<p class="sq-help">Freezes claims &amp; stamps draw time for all guests</p>';
    }
    html += '<button class="sq-btn" data-act="edit-scores">Edit Scores</button>';
    html += '<button class="sq-btn" data-act="sync-score">Sync Live Score</button>';
    html += '</div></div>';
    return html;
  }

  function renderProps() {
    const b = board();
    if (!state.guest.name) {
      return '<div class="sq-card sq-stack"><h2>Join Party Props</h2>' +
        '<label class="sq-label">Display name<input class="sq-guest-name" value=""></label>' +
        '<button class="sq-btn sq-btn-primary" data-act="save-guest">Continue</button></div>';
    }
    const locked = Boolean(b.props_locked_at);
    if (!locked) return renderPropsOpen(b);
    return renderPropsLive(b);
  }

  function renderPropsOpen(b) {
    const props = PropsTpl.labeledProps(b.team_top, b.team_left);
    const picked = PropsTpl.PROP_IDS.filter(function (id) { return state.propPicks[id]; }).length;
    let html = '<div class="sq-card"><p>Playing as ' + escapeHtml(state.guest.name) + '</p>' +
      '<p class="sq-help">Locks at kickoff · ' + guestSubmitLabel(state.payload.prop_entries_count || 0) + '</p></div>';
    props.forEach(function (prop) {
      html += '<div class="sq-prop sq-card"><h3>' + escapeHtml(prop.title) + '</h3><div class="sq-pills">';
      prop.options.forEach(function (opt) {
        const on = state.propPicks[prop.id] === opt.id;
        html += '<button type="button" class="sq-pill' + (on ? ' is-on' : '') + '" data-prop="' + prop.id + '" data-opt="' + opt.id + '">' +
          escapeHtml(opt.label) + '</button>';
      });
      html += '</div></div>';
    });
    html += '<div class="sq-card sq-stack"><h3>Tiebreaker: Total Combined Points</h3>' +
      '<input class="sq-input" id="sq-tiebreaker" inputmode="numeric" placeholder="47" value="' + escapeHtml(state.tiebreaker) + '"></div>';
    html += '<div class="sq-sticky-bar"><span>' + picked + ' of 10 picked</span>' +
      '<button class="sq-btn sq-btn-primary" data-act="save-props">Save Picks</button></div>';
    if (isHost()) {
      html += '<div class="sq-host-bar"><button class="sq-btn" data-act="lock-props">Lock Props</button></div>';
    }
    return html;
  }

  function renderPropsLive(b) {
    const entries = state.payload.prop_entries || [];
    const ranked = Logic.rankPropEntries(entries, b.prop_results || {}, b.scores || {});
    const mine = ranked.find(function (row) { return row.guest_token === state.guest.token; })
      || Logic.scoreProps(state.propPicks, b.prop_results || {});
    const graded = Logic.scoreProps(
      (entries.find(function (e) { return e.guest_token === state.guest.token; }) || {}).picks || state.propPicks,
      b.prop_results || {}
    );
    let html = '<div class="sq-card"><h2>Your Score</h2><p>' + graded.correct + ' / 10</p>' +
      '<p class="sq-help">Rank ' + (mine.rank || '—') + ' · ' + graded.graded + ' of 10 graded</p></div>';

    if (isHost()) {
      const n = Logic.PROP_IDS.filter(function (id) { return b.prop_results && b.prop_results[id]; }).length;
      html += '<div class="sq-card"><p>Official Super Bowl LXI Results · ' + n + ' of 10 graded · Manual overrides always win</p>' +
        '<div class="sq-host-bar"><button class="sq-btn" data-act="sync-official">Sync Official Results</button></div></div>';
    }

    html += '<h2>Party Leaderboard</h2><div class="sq-leader">';
    ranked.forEach(function (row) {
      html += '<div class="sq-leader-row' + (row.guest_token === state.guest.token ? ' is-me' : '') + (row.rank === 1 ? ' is-first' : '') + '">' +
        '<span>' + rankLabel(row.rank) + ' · ' + escapeHtml(row.guest_name) + '</span>' +
        '<span>' + row.correct + ' / 10' + (row.diff != null ? ' · tiebreak ' + row.diff : '') + '</span></div>';
    });
    html += '</div>';

    html += '<h2>Graded Props</h2>';
    const props = PropsTpl.labeledProps(b.team_top, b.team_left);
    graded.breakdown.forEach(function (row) {
      const prop = props.find(function (p) { return p.id === row.id; });
      const mark = row.state === 'correct' ? '✓ Correct' : row.state === 'missed' ? '✕ Missed' : 'Pending';
      html += '<div class="sq-card sq-prop"><h3>' + escapeHtml(prop.title) + '</h3>' +
        '<p>Your pick: ' + escapeHtml(PropsTpl.optionLabel(row.id, row.pick, b.team_top, b.team_left) || '—') + '</p>' +
        '<p>' + mark + (row.actual ? ' · ' + escapeHtml(PropsTpl.optionLabel(row.id, row.actual, b.team_top, b.team_left)) : '') + '</p>';
      if (isHost()) {
        html += '<div class="sq-pills">';
        prop.options.forEach(function (opt) {
          const on = b.prop_results && b.prop_results[row.id] === opt.id;
          html += '<button type="button" class="sq-pill' + (on ? ' is-on' : '') + '" data-grade="' + row.id + '" data-opt="' + opt.id + '">' +
            escapeHtml(opt.label) + '</button>';
        });
        html += '</div>';
      }
      html += '</div>';
    });
    html += '<p class="sq-help"><a href="/dashboard/?mode=signup">Track picks all year free on Booki →</a></p>';
    return html;
  }

  function renderLayer() {
    const layer = document.getElementById('sq-layer');
    let html = '';
    if (state.toast) html += '<div class="sq-toast">' + escapeHtml(state.toast) + '</div>';

    const guestCheckout = state.view === 'board' && board() && state.tab === 'squares' && !isHost()
      && board().status === 'open' && state.selected.length > 0 && !state.checkoutOpen && !state.releaseCell;
    const sheetOpen = window.innerWidth < 900 && state.view === 'board' && board() && state.tab === 'squares' && (
      state.hostCell ||
      state.releaseCell ||
      state.checkoutOpen ||
      state.identityEdit
    );
    document.body.classList.toggle('sq-sheet-open', Boolean(sheetOpen));
    document.body.classList.toggle('sq-checkout-open', Boolean(guestCheckout));
    if (guestCheckout) {
      html += '<div class="sq-sticky-bar sq-checkout-bar">' +
        '<span>' + escapeHtml(checkoutSummary()) + '</span>' +
        '<button class="sq-btn" data-act="clear-selection">Clear</button>' +
        '<button class="sq-btn sq-btn-primary" data-act="checkout">' + escapeHtml(checkoutLabel()) + '</button>' +
      '</div>';
    }
    if (sheetOpen) {
      html += '<div class="sq-overlay sq-sheet-overlay" data-act="close-sheet">' +
        '<div class="sq-sheet" data-stop="1">' + closeButton('close-sheet') + renderClaimPanel() + '</div></div>';
    }

    if (state.modal === 'publish') html += renderPublishModal();
    if (state.modal === 'boards') html += renderBoardsDrawer();
    if (state.modal === 'scores') html += renderScoresModal();
    if (state.modal === 'login-needed') html += renderLoginNeeded();

    if (state.runtime && state.runtime.sandbox && !state.sandboxHidden && state.sandboxOpen) {
      html += '<div class="sq-overlay sq-sandbox-overlay" data-act="sandbox-toggle"></div>' +
        '<div class="sq-sandbox is-open">' +
        closeButton('sandbox-toggle') +
        '<button class="sq-btn sq-sandbox-toggle" data-act="sandbox-toggle">Sandbox</button>' +
        '<button class="sq-btn" data-act="sandbox-role">' + (state.sandboxGuestMode ? 'Return to Host Mode' : 'Simulate Guest') + '</button>' +
        '<button class="sq-btn" data-act="sandbox-seed">Seed Sample Party (42/100)</button>' +
        '<button class="sq-btn" data-act="sandbox-conflict">Force 409 conflict</button>' +
        '<button class="sq-btn" data-act="sandbox-lock">Jump to locked + scores</button>' +
        '<button class="sq-btn" data-act="sandbox-props">Jump to props leaderboard</button>' +
        '<button class="sq-btn" data-act="sandbox-confirm">Preview email confirm</button>' +
        '<button class="sq-btn sq-btn-ghost" data-act="sandbox-hide">Dismiss</button></div>';
    }
    layer.innerHTML = html;
    if (state.modal && state.modal !== state._openedModal) {
      const modal = layer.querySelector('.sq-modal');
      if (modal) modal.scrollTop = 0;
    }
    state._openedModal = state.modal || null;
    const sheet = layer.querySelector('.sq-sheet');
    if (sheet && !state._sheetWasOpen) sheet.scrollTop = 0;
    state._sheetWasOpen = Boolean(sheet);
  }

  function renderPublishModal() {
    const d = state.draft;
    const name = d.host_display_name || 'Host';
    if (state.confirmEmail) {
      return '<div class="sq-overlay" data-act="close-modal"><div class="sq-modal" data-stop="1">' +
        closeButton('close-modal') +
        '<h2>Check your email to confirm your Booki account — your board draft is saved and will publish automatically when you click the link</h2>' +
        '<p class="sq-help">' + escapeHtml(state.confirmEmail) + '</p>' +
        '<button class="sq-btn sq-btn-primary" data-act="resend">Resend confirmation email</button>' +
        '<button class="sq-btn" data-act="switch-login">Log in</button>' +
        (state.runtime.sandbox ? '<button class="sq-btn" data-act="sandbox-finish-confirm">Simulate email confirm</button>' : '') +
        '</div></div>';
    }
    return '<div class="sq-overlay" data-act="close-modal"><div class="sq-modal" data-stop="1">' +
      closeButton('close-modal') +
      '<p class="sq-chip">' + escapeHtml(d.title) + ' · Hosted by ' + escapeHtml(name) + '</p>' +
      '<div class="sq-seg"><button type="button" class="' + (state.publishTab === 'signup' ? 'is-on' : '') + '" data-act="tab-signup">Sign up</button>' +
      '<button type="button" class="' + (state.publishTab === 'login' ? 'is-on' : '') + '" data-act="tab-login">Log in</button></div>' +
      (state.publishTab === 'signup' ? '<label class="sq-label">Display Name<input id="sq-pub-name" value="' + escapeHtml(d.host_display_name) + '"></label>' : '') +
      '<label class="sq-label">Email<input id="sq-pub-email" type="email" value="' + escapeHtml(state.publishEmail) + '" autocomplete="email"></label>' +
      (state.publishError ? '<p class="sq-error" id="sq-pub-error">' + escapeHtml(state.publishError) + '</p>' : '') +
      '<label class="sq-label">Password<input id="sq-pub-pass" type="password" value="' + escapeHtml(state.publishPassword) + '" autocomplete="current-password"></label>' +
      '<button class="sq-btn sq-btn-primary" data-act="publish">' + (state.publishBusy ? 'Publishing…' : 'Publish &amp; Copy Share Link') + '</button>' +
      '</div></div>';
  }

  function renderBoardsDrawer() {
    let html = '<div class="sq-overlay" data-act="close-modal"><aside class="sq-drawer" data-stop="1">' +
      closeButton('close-modal') + '<h2>My Boards</h2>';
    if (!state.myBoards.length) html += '<p class="sq-help">No boards yet.</p>';
    state.myBoards.forEach(function (row) {
      const status = row.status === 'final' ? 'Final' : row.status === 'locked' ? 'Locked' : 'Open';
      html += '<div class="sq-board-item"><strong>' + escapeHtml(row.title) + '</strong>' +
        '<span class="sq-help">' + status + ' · ' + (row.claimed_count || 0) + '/100</span>' +
        '<div class="sq-host-bar"><a class="sq-btn" href="' + Logic.sharePath(row.slug) + '">Open</a>' +
        '<button class="sq-btn" data-copy="' + escapeHtml(row.slug) + '">Share Link</button></div></div>';
    });
    html += '<button class="sq-btn" data-act="close-modal">Close</button></aside></div>';
    return html;
  }

  function renderScoresModal() {
    const scores = (board() && board().scores) || {};
    function pair(key, label) {
      const sc = scores[key] || {};
      return '<div class="sq-row"><label class="sq-label">' + label + ' ' + escapeHtml(board().team_top) +
        '<input data-score="' + key + '-top" inputmode="numeric" value="' + (sc.top == null ? '' : sc.top) + '"></label>' +
        '<label class="sq-label">' + label + ' ' + escapeHtml(board().team_left) +
        '<input data-score="' + key + '-left" inputmode="numeric" value="' + (sc.left == null ? '' : sc.left) + '"></label></div>';
    }
    return '<div class="sq-overlay" data-act="close-modal"><div class="sq-modal" data-stop="1">' +
      closeButton('close-modal') + '<h2>Edit Scores</h2>' +
      pair('q1', 'Q1') + pair('half', 'Half') + pair('q3', 'Q3') + pair('final', 'Final') +
      '<button class="sq-btn sq-btn-primary" data-act="save-scores">Save scores</button></div></div>';
  }

  function renderLoginNeeded() {
    return '<div class="sq-overlay" data-act="close-modal"><div class="sq-modal" data-stop="1">' +
      closeButton('close-modal') +
      '<h2>Log in to see My Boards</h2>' +
      '<button class="sq-btn sq-btn-primary" data-act="open-publish-login">Log in</button></div></div>';
  }

  function closeButton(act) {
    return '<button type="button" class="sq-close" data-act="' + act + '" aria-label="Close">×</button>';
  }

  function dismissOpenLayers() {
    let changed = false;
    if (state.modal) {
      state.modal = null;
      changed = true;
    }
    if (state.hostCell || state.releaseCell || state.checkoutOpen || state.identityEdit) {
      state.hostCell = null;
      state.releaseCell = null;
      state.checkoutOpen = false;
      state.identityEdit = false;
      changed = true;
    }
    if (state.sandboxOpen) {
      state.sandboxOpen = false;
      changed = true;
    }
    if (changed) render();
  }

  function visibleField(selector) {
    const nodes = Array.prototype.slice.call(document.querySelectorAll(selector));
    for (let i = 0; i < nodes.length; i++) {
      if (nodes[i].offsetParent !== null) return nodes[i];
    }
    return nodes[0] || null;
  }

  function guestSubmitLabel(count) {
    return count === 1 ? '1 guest submitted' : (count + ' guests submitted');
  }

  function rankLabel(rank) {
    if (rank === 1) return '1st';
    if (rank === 2) return '2nd';
    if (rank === 3) return '3rd';
    return String(rank) + 'th';
  }

  function readCreateForm() {
    const form = document.getElementById('sq-create-form');
    if (!form) return;
    state.draft.title = form.title.value.trim() || 'Super Bowl LXI Party';
    state.draft.team_top = form.team_top.value.trim() || 'AFC Champ';
    state.draft.team_left = form.team_left.value.trim() || 'NFC Champ';
    state.draft.group_note = form.group_note.value.trim();
    state.draft.include_party_props = form.include_party_props.checked;
  }

  async function onClaim() {
    if (isHost()) return;
    const nameInput = visibleField('.sq-guest-name');
    const initInput = visibleField('.sq-guest-initials');
    if (nameInput) state.guest.name = nameInput.value.trim();
    if (initInput) state.guest.initials = Logic.normalizeInitials(initInput.value) || Logic.deriveInitials(state.guest.name);
    if (!state.guest.name) { toast('Enter your name'); return; }
    if (state.guest.initials.length < 2) { toast('Initials need 2–3 characters'); return; }
    saveGuest();
    const res = await state.runtime.api.claim(state.slug, {
      guest_token: state.guest.token,
      guest_name: state.guest.name,
      guest_initials: state.guest.initials,
      cells: state.selected,
    });
    if (res.status === 409) {
      const taken = (res.data && res.data.taken) || (res.data && res.data.row != null ? [{ row: res.data.row, col: res.data.col }] : []);
      toast((res.data && res.data.message) || Logic.conflictMessage(taken));
      if (taken.length) {
        state.selected = state.selected.filter(function (item) {
          return !taken.some(function (hit) { return Number(hit.row) === item.row && Number(hit.col) === item.col; });
        });
      }
      state.checkoutOpen = false;
      await refreshBoard();
      return;
    }
    if (res.status >= 400) {
      toast((res.data && (res.data.message || res.data.error)) || 'Could not claim');
      return;
    }
    state.selected = [];
    state.checkoutOpen = false;
    toast('Squares claimed');
    await refreshBoard();
  }

  async function publishOrPrompt() {
    const session = await state.runtime.auth.getSession();
    if (session && !session.pending) {
      state.session = session;
      const display = state.draft.host_display_name
        || (session.user && session.user.user_metadata && (session.user.user_metadata.display_name || session.user.user_metadata.name))
        || (session.user && session.user.email && session.user.email.split('@')[0])
        || 'Host';
      const slug = await publishDraft(state.draft, display);
      if (!slug) return;
      window.location.href = Logic.sharePath(slug);
      return;
    }
    state.modal = 'publish';
    state.confirmEmail = '';
    state.publishTab = 'signup';
    renderLayer();
  }

  async function onPublish() {
    const email = ((document.getElementById('sq-pub-email') || {}).value || '').trim();
    const password = (document.getElementById('sq-pub-pass') || {}).value || '';
    const nameEl = document.getElementById('sq-pub-name');
    if (nameEl) state.draft.host_display_name = nameEl.value.trim();
    state.publishEmail = email;
    state.publishPassword = password;
    if (!email || !password) {
      state.publishError = 'Email and password are required';
      renderLayer();
      return;
    }
    if (!Logic.isValidEmail(email)) {
      state.publishError = 'Enter a valid email address';
      renderLayer();
      return;
    }
    state.publishError = '';
    state.publishBusy = true;
    renderLayer();

    const session = await state.runtime.auth.getSession();
    if (session && !session.pending && state.publishTab === 'login') {
      // already signed in
    }

    if (state.publishTab === 'signup') {
      localStorage.setItem(DRAFT_KEY, JSON.stringify(state.draft));
      const result = await state.runtime.auth.signUp({
        email: email,
        password: password,
        displayName: state.draft.host_display_name || 'Host',
      });
      if (result.error) {
        state.publishBusy = false;
        toast(result.error.message || 'Sign up failed');
        renderLayer();
        return;
      }
      const newSession = result.data && result.data.session;
      if (!newSession) {
        state.confirmEmail = email;
        state.publishBusy = false;
        renderLayer();
        return;
      }
      state.session = newSession;
    } else {
      const result = await state.runtime.auth.signIn({ email: email, password: password });
      if (result.error || !(result.data && result.data.session)) {
        state.publishBusy = false;
        toast((result.error && result.error.message) || 'Log in failed');
        renderLayer();
        return;
      }
      state.session = result.data.session;
    }

    const display = state.draft.host_display_name
      || (state.session.user && state.session.user.user_metadata && state.session.user.user_metadata.display_name)
      || 'Host';
    const slug = await publishDraft(state.draft, display);
    state.publishBusy = false;
    if (!slug) { renderLayer(); return; }
    localStorage.removeItem(DRAFT_KEY);
    state.modal = null;
    window.location.href = Logic.sharePath(slug);
  }

  document.addEventListener('click', async function (event) {
    const stop = event.target.closest('[data-stop]');
    const actEl = event.target.closest('[data-act]');
    const cellEl = event.target.closest('.sq-cell');
    const tabEl = event.target.closest('[data-tab]');
    const pillMax = event.target.closest('[data-max]');
    const propEl = event.target.closest('[data-prop]');
    const gradeEl = event.target.closest('[data-grade]');
    const copyEl = event.target.closest('[data-copy]');

    if (event.target.classList.contains('sq-overlay') && !stop) {
      dismissOpenLayers();
      return;
    }

    if (pillMax) {
      const label = pillMax.getAttribute('data-max');
      state.draft.max_squares_per_guest = label === 'No limit' ? null : Number(label);
      readCreateForm();
      render();
      return;
    }

    if (tabEl) {
      state.tab = tabEl.getAttribute('data-tab');
      render();
      return;
    }

    if (propEl) {
      state.propPicks[propEl.getAttribute('data-prop')] = propEl.getAttribute('data-opt');
      render();
      return;
    }

    if (gradeEl && isHost()) {
      const propId = gradeEl.getAttribute('data-grade');
      const opt = gradeEl.getAttribute('data-opt');
      const current = board().prop_results && board().prop_results[propId];
      await state.runtime.api.hostPropsGrade(state.slug, current === opt ? { prop_id: propId, clear: true } : { prop_id: propId, value: opt });
      await refreshBoard();
      return;
    }

    if (copyEl) {
      copyText(shareUrl(copyEl.getAttribute('data-copy')));
      return;
    }

    if (cellEl && state.view === 'board' && state.tab === 'squares') {
      const row = Number(cellEl.getAttribute('data-row'));
      const col = Number(cellEl.getAttribute('data-col'));
      const cell = cells().find(function (c) { return c.row_idx === row && c.col_idx === col; }) || {};
      if (isHost() && board().status === 'open') {
        state.hostCell = { row: row, col: col };
        state.selected = [{ row: row, col: col }];
        render();
        return;
      }
      if (board().status !== 'open') return;
      if (cell.mine) {
        state.releaseCell = { row: row, col: col };
        state.selected = [];
        state.checkoutOpen = false;
        render();
        return;
      }
      if (cell.claimed) return;
      const idx = state.selected.findIndex(function (s) { return s.row === row && s.col === col; });
      if (idx >= 0) state.selected.splice(idx, 1);
      else {
        const remaining = Logic.remainingAllowance(board().max_squares_per_guest, myClaimed().length);
        if (state.selected.length >= remaining) {
          toast('This board allows ' + board().max_squares_per_guest + ' squares per guest.');
          return;
        }
        state.selected.push({ row: row, col: col });
      }
      render();
      return;
    }

    if (!actEl) return;
    const act = actEl.getAttribute('data-act');

    if (act === 'share') copyText(shareUrl(state.slug || ''));
    if (act === 'fit') { state.fit = !state.fit; render(); }
    if (act === 'spotlight') { state.spotlight = !state.spotlight; render(); }
    if (act === 'my-boards') {
      const session = await state.runtime.auth.getSession();
      if (!session || session.pending) { state.modal = 'login-needed'; renderLayer(); return; }
      const res = await state.runtime.api.getMyBoards();
      state.myBoards = (res.data && res.data.boards) || [];
      state.modal = 'boards';
      renderLayer();
    }
    if (act === 'close-modal' || act === 'close-sheet') { dismissOpenLayers(); return; }
    if (act === 'claim') onClaim();
    if (act === 'clear-selection') { state.selected = []; render(); }
    if (act === 'checkout') {
      if (guestReady()) onClaim();
      else { state.checkoutOpen = true; render(); }
    }
    if (act === 'edit-identity') { state.identityEdit = true; render(); }
    if (act === 'save-identity') {
      const nameInput = visibleField('.sq-guest-name');
      const initInput = visibleField('.sq-guest-initials');
      if (nameInput) state.guest.name = nameInput.value.trim();
      if (initInput) state.guest.initials = Logic.normalizeInitials(initInput.value) || Logic.deriveInitials(state.guest.name);
      if (!guestReady()) { toast('Enter your name and 2–3 initials'); return; }
      saveGuest();
      state.identityEdit = false;
      render();
    }
    if (act === 'release') {
      const sel = state.releaseCell;
      if (!sel) return;
      await state.runtime.api.unclaim(state.slug, { guest_token: state.guest.token, row: sel.row, col: sel.col });
      state.releaseCell = null;
      await refreshBoard();
    }
    if (act === 'lock-only' || act === 'lock-rand') {
      const res = await state.runtime.api.hostLock(state.slug, { randomize: act === 'lock-rand' });
      if (res.status >= 400) toast((res.data && res.data.error) || 'Could not lock');
      state.reveal = act === 'lock-rand';
      await refreshBoard();
      setTimeout(function () { state.reveal = false; render(); }, 1000);
    }
    if (act === 'edit-scores') { state.modal = 'scores'; renderLayer(); }
    if (act === 'save-scores') {
      const scores = {};
      ['q1', 'half', 'q3', 'final'].forEach(function (key) {
        const top = document.querySelector('[data-score="' + key + '-top"]');
        const left = document.querySelector('[data-score="' + key + '-left"]');
        if (top && left && top.value !== '' && left.value !== '') {
          scores[key] = { top: Number(top.value), left: Number(left.value) };
        }
      });
      await state.runtime.api.hostScores(state.slug, { scores: scores });
      state.modal = null;
      await refreshBoard();
    }
    if (act === 'sync-score') {
      const res = await state.runtime.api.hostSyncScore(state.slug);
      const suggested = res.data && res.data.suggested_scores;
      if (!suggested || !Object.keys(suggested).length) {
        toast('No live score available yet — enter scores manually');
        state.modal = 'scores';
        renderLayer();
        return;
      }
      await state.runtime.api.hostScores(state.slug, { scores: suggested });
      await refreshBoard();
      toast('Live score applied');
    }
    if (act === 'host-edit') {
      const hostNameEl = visibleField('.sq-host-name');
      const hostInitEl = visibleField('.sq-host-initials');
      const name = hostNameEl ? hostNameEl.value.trim() : '';
      const initials = Logic.normalizeInitials(hostInitEl ? hostInitEl.value : '');
      await state.runtime.api.hostCell(state.slug, {
        action: 'edit', row: state.hostCell.row, col: state.hostCell.col,
        guest_name: name, guest_initials: initials,
      });
      state.hostCell = null;
      state.selected = [];
      await refreshBoard();
    }
    if (act === 'host-clear') {
      await state.runtime.api.hostCell(state.slug, { action: 'clear', row: state.hostCell.row, col: state.hostCell.col });
      state.hostCell = null;
      state.selected = [];
      await refreshBoard();
    }
    if (act === 'save-guest') {
      const input = visibleField('.sq-guest-name');
      state.guest.name = (input && input.value.trim()) || '';
      state.guest.initials = Logic.deriveInitials(state.guest.name);
      saveGuest();
      render();
    }
    if (act === 'save-props') {
      const tb = document.getElementById('sq-tiebreaker');
      state.tiebreaker = tb ? tb.value : state.tiebreaker;
      const res = await state.runtime.api.submitProps(state.slug, {
        guest_token: state.guest.token,
        guest_name: state.guest.name,
        picks: state.propPicks,
        tiebreaker_total: state.tiebreaker,
      });
      if (res.status >= 400) toast((res.data && res.data.error) || 'Could not save picks');
      else toast('Picks saved');
      await refreshBoard();
    }
    if (act === 'lock-props') {
      await state.runtime.api.hostPropsLock(state.slug);
      await refreshBoard();
    }
    if (act === 'sync-official') {
      await state.runtime.api.hostPropsSyncOfficial(state.slug);
      await refreshBoard();
    }
    if (act === 'tab-signup') { state.publishTab = 'signup'; state.confirmEmail = ''; state.publishError = ''; renderLayer(); }
    if (act === 'tab-login' || act === 'switch-login') { state.publishTab = 'login'; state.confirmEmail = ''; state.publishError = ''; state.modal = 'publish'; renderLayer(); }
    if (act === 'open-publish-login') { state.modal = 'publish'; state.publishTab = 'login'; renderLayer(); }
    if (act === 'publish') onPublish();
    if (act === 'resend') {
      await state.runtime.auth.resend(state.confirmEmail);
      toast('Confirmation email sent');
    }
    if (act === 'sandbox-toggle') { state.sandboxOpen = !state.sandboxOpen; render(); }
    if (act === 'sandbox-hide') { state.sandboxHidden = true; state.sandboxOpen = false; render(); }
    if (act === 'sandbox-role') {
      state.selected = [];
      state.hostCell = null;
      if (state.sandboxGuestMode) {
        if (state.runtime.auth.restoreHostSession) await state.runtime.auth.restoreHostSession();
        state.session = await state.runtime.auth.getSession();
        state.sandboxGuestMode = false;
        localStorage.removeItem('booki_squares_sandbox_guest_mode');
        toast('Returned to Host Mode');
      } else {
        if (state.runtime.auth.stashHostSession) await state.runtime.auth.stashHostSession();
        state.guest = { token: uuid(), name: 'Guest ' + Math.floor(Math.random() * 90 + 10), initials: '' };
        state.guest.initials = Logic.deriveInitials(state.guest.name);
        saveGuest();
        await state.runtime.auth.clearSession();
        state.session = null;
        state.sandboxGuestMode = true;
        localStorage.setItem('booki_squares_sandbox_guest_mode', '1');
        toast('Now acting as a guest');
      }
      state.sandboxOpen = false;
      if (state.slug) await refreshBoard();
      else render();
    }
    if (act === 'sandbox-seed') {
      const seeded = await state.runtime.api.seedSampleParty(state.slug || null);
      window.location.href = Logic.sharePath(seeded.slug) + (window.location.search || '?demo=1');
    }
    if (act === 'sandbox-conflict') {
      state.runtime.api.forceNextConflict();
      toast('Next claim will 409');
    }
    if (act === 'sandbox-lock' && state.slug) {
      await state.runtime.api.applySandboxScores(state.slug, null, false);
      await refreshBoard();
    }
    if (act === 'sandbox-props' && state.slug) {
      await state.runtime.api.applySandboxScores(state.slug, null, true);
      state.tab = 'props';
      await refreshBoard();
    }
    if (act === 'sandbox-confirm') {
      state.modal = 'publish';
      state.confirmEmail = 'preview@example.com';
      renderLayer();
    }
    if (act === 'sandbox-finish-confirm') {
      await state.runtime.auth.confirmSandboxEmail();
      state.session = await state.runtime.auth.getSession();
      await resumePublishIfReady();
      state.modal = null;
      if (state.slug) await refreshBoard();
      else render();
    }
  });

  document.addEventListener('keydown', function (event) {
    if (event.key === 'Escape') dismissOpenLayers();
  });

  document.addEventListener('submit', function (event) {
    if (event.target && event.target.id === 'sq-create-form') {
      event.preventDefault();
      readCreateForm();
      publishOrPrompt();
    }
  });

  document.addEventListener('input', function (event) {
    if (event.target && event.target.classList.contains('sq-guest-name')) {
      state.guest.name = event.target.value;
      const root = event.target.closest('.sq-sheet, .sq-rail, .sq-card') || document;
      const initials = root.querySelector('.sq-guest-initials');
      if (initials && (!initials.value || initials.dataset.auto !== '0')) {
        state.guest.initials = Logic.deriveInitials(state.guest.name);
        initials.value = state.guest.initials;
      }
      saveGuest();
    }
    if (event.target && event.target.classList.contains('sq-guest-initials')) {
      event.target.dataset.auto = '0';
      state.guest.initials = Logic.normalizeInitials(event.target.value);
      saveGuest();
    }
    if (event.target && event.target.id === 'sq-tiebreaker') state.tiebreaker = event.target.value;
  });

  boot().catch(function (err) {
    document.getElementById('sq-main').innerHTML = '<div class="sq-card"><p>Could not start Squares.</p></div>';
    console.error(err);
  });
})();
