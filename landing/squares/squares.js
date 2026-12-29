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
  const PENDING_SEL_PREFIX = 'booki_squares_pending_sel_';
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
    pendingAction: null,
    customizeOpen: false,
    selectedPeriod: null,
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
      board_size: 100,
      reverse_enabled: false,
      unsold_rule: 'rollover',
    };
  }

  function loadGuest() {
    try {
      const raw = JSON.parse(localStorage.getItem(GUEST_KEY) || 'null');
      if (raw && raw.token) {
        const placeholder = Logic.isPlaceholderGuestName(raw.name);
        return {
          token: raw.token,
          name: placeholder ? '' : String(raw.name || ''),
          initials: placeholder ? '' : String(raw.initials || ''),
          confirmed: placeholder ? false : raw.confirmed !== false,
          savedName: placeholder ? '' : String(raw.savedName || raw.name || ''),
          savedInitials: placeholder ? '' : String(raw.savedInitials || raw.initials || ''),
        };
      }
    } catch (e) { /* ignore */ }
    const guest = { token: uuid(), name: '', initials: '', confirmed: false, savedName: '', savedInitials: '' };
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

  function renderToast() {
    const root = document.getElementById('sq-toast');
    if (!root) return;
    root.innerHTML = state.toast ? '<div class="sq-toast">' + escapeHtml(state.toast) + '</div>' : '';
  }

  function toast(message) {
    state.toast = message;
    renderToast();
    setTimeout(function () {
      if (state.toast === message) {
        state.toast = '';
        renderToast();
      }
    }, 2800);
  }

  function isTypingInBoardUi() {
    const el = document.activeElement;
    if (!el) return false;
    const tag = el.tagName;
    if (tag !== 'INPUT' && tag !== 'TEXTAREA') return false;
    return Boolean(el.closest('#sq-layer, .sq-rail, #sq-main'));
  }

  function wantsDemoQuery() {
    const params = new URLSearchParams(window.location.search);
    return params.get('demo') === '1' || Boolean(state.runtime && state.runtime.sandbox);
  }

  function boardHref(slug) {
    return Logic.sharePath(slug) + (wantsDemoQuery() ? '?demo=1' : '');
  }

  function shareUrl(slug) {
    return window.location.origin + boardHref(slug);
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

  function boardSize() {
    return Logic.normalizeBoardSize(board() && board().board_size);
  }

  function boardDims() {
    return Logic.boardDims(boardSize());
  }

  function openCount() {
    return boardSize() - Logic.claimedCount(cells().map(function (c) {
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
    if (!opts.useEtag) restorePendingSelection();
    else prunePendingSelection();
    if (opts.useEtag && isTypingInBoardUi()) return;
    render();
  }

  function pendingSelectionKey() {
    return PENDING_SEL_PREFIX + (state.slug || '');
  }

  function persistPendingSelection() {
    if (!state.slug) return;
    try {
      if (!state.selected.length || isHost()) sessionStorage.removeItem(pendingSelectionKey());
      else sessionStorage.setItem(pendingSelectionKey(), JSON.stringify(state.selected));
    } catch (e) { /* ignore */ }
  }

  function readStoredPendingSelection() {
    try {
      const raw = JSON.parse(sessionStorage.getItem(pendingSelectionKey()) || '[]');
      if (!Array.isArray(raw)) return [];
      return raw.map(function (item) {
        return { row: Number(item.row), col: Number(item.col) };
      }).filter(function (item) {
        return Number.isInteger(item.row) && Number.isInteger(item.col);
      });
    } catch (e) {
      return [];
    }
  }

  function validPendingSelection(list) {
    if (!board() || board().status !== 'open' || isHost()) return [];
    return (list || []).filter(function (item) {
      const cell = cells().find(function (c) { return c.row_idx === item.row && c.col_idx === item.col; });
      return cell && !cell.claimed;
    });
  }

  function restorePendingSelection() {
    if (state.selected.length) {
      prunePendingSelection();
      return;
    }
    state.selected = validPendingSelection(readStoredPendingSelection());
    persistPendingSelection();
  }

  function prunePendingSelection() {
    if (!state.selected.length) return;
    state.selected = validPendingSelection(state.selected);
    persistPendingSelection();
  }

  function renderBoardKeepingScroll() {
    const x = window.scrollX;
    const y = window.scrollY;
    render();
    window.scrollTo(x, y);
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
      history.replaceState({}, '', boardHref(created));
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
      board_size: Logic.normalizeBoardSize(draft.board_size),
      reverse_enabled: draft.reverse_enabled === true,
      unsold_rule: draft.unsold_rule === 'host_keeps' ? 'host_keeps' : 'rollover',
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
    bits.push('<button class="sq-btn" data-act="my-boards">My Boards</button>');
    el.innerHTML = bits.join('');
  }

  function teamShort(name) {
    const value = String(name || '').trim();
    if (/^AFC\b/i.test(value)) return 'AFC';
    if (/^NFC\b/i.test(value)) return 'NFC';
    return value || 'Team';
  }

  function customizeSummary(d) {
    const bits = ['Customize rules'];
    bits.push(d.include_party_props ? 'Props on' : 'Props off');
    bits.push(d.unsold_rule === 'host_keeps' ? 'Host keeps' : 'Rollover');
    if (d.reverse_enabled) bits.push('Reverse on');
    bits.push(teamShort(d.team_top) + ' vs ' + teamShort(d.team_left));
    return bits.join(' · ');
  }

  function switchBtn(act, on, label) {
    return '<button type="button" class="sq-switch' + (on ? ' is-on' : '') + '" role="switch" aria-checked="' +
      (on ? 'true' : 'false') + '" data-act="' + act + '" aria-label="' + escapeHtml(label) + '">' +
      '<span class="sq-switch-knob"></span></button>';
  }

  function notePreset(label, value, current) {
    return '<button type="button" class="sq-pill' + (current === value ? ' is-on' : '') + '" data-note="' +
      escapeHtml(value) + '">' + escapeHtml(label) + '</button>';
  }

  function renderCreate() {
    const d = state.draft;
    const max = d.max_squares_per_guest;
    let html = (
      '<section class="sq-hero sq-hero-compact">' +
        '<h1>Run Super Bowl Squares in 60 seconds</h1>' +
        '<p>Create a board, drop the link in your group chat, and let everyone claim squares on their phone.</p>' +
      '</section>' +
      '<form class="sq-card sq-form sq-create-form glass-panel" id="sq-create-form">' +
        field('Board Name', 'title', d.title) +
        '<div><div class="sq-help">Board Size</div><div class="sq-seg sq-size-seg" data-pills="size">' +
          sizeBtn(100, d.board_size === 100) + sizeBtn(50, d.board_size === 50) + sizeBtn(25, d.board_size === 25) +
        '</div></div>' +
        '<div><div class="sq-help">Optional Note</div>' +
          '<div class="sq-pills sq-note-presets">' +
            notePreset('Just for fun', 'Just for fun', d.group_note) +
            notePreset('Office party', 'Office party', d.group_note) +
            notePreset('Family party', 'Family party', d.group_note) +
            notePreset('Casual group', 'Casual group', d.group_note) +
          '</div>' +
          '<input name="group_note" maxlength="140" placeholder="Custom note" value="' + escapeHtml(d.group_note) + '">' +
          '<span class="sq-help">Display only · Booki never handles money</span>' +
        '</div>' +
        '<button type="button" class="sq-customize" data-act="toggle-customize" aria-expanded="' +
          (state.customizeOpen ? 'true' : 'false') + '">' +
          '<span class="sq-customize-text">' + escapeHtml(customizeSummary(d)) + '</span>' +
          '<span class="sq-customize-caret" aria-hidden="true">' + (state.customizeOpen ? '▴' : '▾') + '</span>' +
        '</button>'
    );
    if (state.customizeOpen) {
      html += '<div class="sq-customize-body">' +
        '<div class="sq-row">' +
          field('Top / Away team', 'team_top', d.team_top) +
          field('Left / Home team', 'team_left', d.team_left) +
        '</div>' +
        '<div><div class="sq-help">Max Squares / Guest</div><div class="sq-seg" data-pills="max">' +
          maxBtn('No limit', max == null) + maxBtn('2', max === 2) + maxBtn('5', max === 5) + maxBtn('10', max === 10) +
        '</div><p class="sq-help">Guests see this limit on the board before they claim.</p></div>' +
        '<div class="sq-switch-row"><span>Reverse Squares (75/25)</span>' + switchBtn('toggle-reverse', d.reverse_enabled, 'Reverse Squares') + '</div>' +
        '<p class="sq-help">Each period has a Normal winner and a Reverse winner. Normal uses the last digit of each team’s score. Reverse swaps those two digits. The period’s share splits 75% Normal / 25% Reverse.</p>' +
        '<p class="sq-help">Example: top team ends in 7, left team ends in 3. Normal winner: top 7, left 3. Reverse winner: top 3, left 7.</p>' +
        '<div><div class="sq-help">Unsold Squares</div><div class="sq-seg sq-unsold-seg" data-pills="unsold">' +
          '<button type="button" class="' + (d.unsold_rule !== 'host_keeps' ? 'is-on' : '') + '" data-unsold="rollover">Rollover</button>' +
          '<button type="button" class="' + (d.unsold_rule === 'host_keeps' ? 'is-on' : '') + '" data-unsold="host_keeps">Host keeps</button>' +
        '</div>' +
        '<p class="sq-help">Rollover: if a winning square is unclaimed, its share moves to the next period. If the Final square is unclaimed, the host keeps that share.</p>' +
        '<p class="sq-help">Host keeps: if a winning square is unclaimed, the host keeps that period’s share.</p></div>' +
        '<div class="sq-switch-row"><span>Include Party Props</span>' + switchBtn('toggle-props', d.include_party_props, 'Include Party Props') + '</div>' +
      '</div>';
    }
    html += '<button class="sq-btn sq-btn-primary" type="submit">Create &amp; Get Share Link</button>' +
      '</form>';
    return html;
  }

  function field(label, name, value) {
    return '<label class="sq-label">' + escapeHtml(label) +
      '<input name="' + name + '" value="' + escapeHtml(value) + '"></label>';
  }

  function pill(label, on) {
    return '<button type="button" class="sq-pill' + (on ? ' is-on' : '') + '" data-max="' + escapeHtml(label) + '">' + escapeHtml(label) + '</button>';
  }

  function maxBtn(label, on) {
    return '<button type="button" class="' + (on ? 'is-on' : '') + '" data-max="' + escapeHtml(label) + '">' + escapeHtml(label) + '</button>';
  }

  function sizeBtn(size, on) {
    const dims = Logic.boardDims(size);
    return '<button type="button" class="' + (on ? 'is-on' : '') + '" data-size="' + size + '">' +
      '<strong>' + size + '</strong><span>' + dims.rows + '×' + dims.cols + '</span></button>';
  }

  function renderBoard() {
    if (!state.payload) {
      return '<div class="sq-card"><p>Board not found.</p><p><a href="/squares/">Create a board</a></p></div>';
    }
    const b = board();
    const size = Logic.normalizeBoardSize(b.board_size);
    const claimed = size - openCount();
    const locked = b.status !== 'open';
    const latest = Logic.latestScoredQuarter(b.scores);
    const payouts = Logic.quarterPayouts({
      scores: b.scores,
      cells: cells(),
      reverseEnabled: b.reverse_enabled,
      unsoldRule: b.unsold_rule,
      boardSize: size,
      topDigits: b.top_digits,
      leftDigits: b.left_digits,
    });
    const inspectKey = inspectPeriodKey(payouts, latest);
    const inspectRow = inspectKey ? payouts.find(function (row) { return row.key === inspectKey; }) : null;
    const latestRow = latest ? payouts.find(function (row) { return row.key === latest; }) : null;
    const winner = inspectRow && inspectRow.awards[0] ? inspectRow.awards[0].cell : null;

    let html = '<div class="sq-board-head">' +
      '<h1>' + escapeHtml(b.title) + '</h1>' +
      '<div class="sq-meta">Hosted by ' + escapeHtml(b.host_display_name) +
        (b.group_note ? ' · ' + escapeHtml(b.group_note) : '') + '</div>' +
      '<div class="sq-meta-line">' + openCount() + '/' + size + ' ' + (b.status === 'open' ? 'open' : 'unclaimed') + ' · ' + boardStatusHtml(b) + '</div>' +
      '<div class="sq-status">' +
        '<button class="sq-btn" data-act="fit">' + (state.fit ? 'Zoom' : 'Fit') + '</button>' +
        '<button class="sq-btn" data-act="spotlight">My Squares (' + myClaimed().length + ')</button>' +
        '<button class="sq-btn" data-act="share">Share Link</button>' +
      '</div>' +
      '<p class="sq-rules">' + escapeHtml(Logic.rulesBarText(b)) + '</p></div>';

    if (b.include_party_props) {
      html += '<div class="sq-seg sq-tabs">' +
        '<button type="button" class="' + (state.tab === 'squares' ? 'is-on' : '') + '" data-tab="squares">Squares</button>' +
        '<button type="button" class="' + (state.tab === 'props' ? 'is-on' : '') + '" data-tab="props">Props</button>' +
      '</div>';
    }

    if (state.tab === 'props' && b.include_party_props) {
      html += renderProps();
    } else {
      html += renderSquares(b, locked, winner, latest, claimed, payouts, inspectRow, inspectKey);
    }

    const showConversion = state.tab !== 'props' && (b.status === 'final' || (b.scores && b.scores.final));
    if (!showConversion) {
      html += '<div class="sq-gateway">Running picks with your group next? Track lines, auto-grading, and balances free on Booki. ' +
        '<a href="/dashboard/?mode=signup">Try Booki Free →</a></div>';
    }
    return html;
  }

  function boardStatusHtml(b) {
    const kind = Logic.boardStatusKind(b);
    const label = Logic.boardStatusLabel(b);
    const cls = kind === 'live' ? 'sq-live' : ('sq-status-' + kind);
    return '<span class="' + cls + '">' + escapeHtml(label) + '</span>';
  }

  function inspectPeriodKey(payouts, latest) {
    if (state.selectedPeriod) {
      const chosen = (payouts || []).find(function (row) { return row.key === state.selectedPeriod; });
      if (chosen && !chosen.pending) return state.selectedPeriod;
    }
    return latest;
  }

  function awardKindLabel(award) {
    if (!award) return '';
    if (award.kind === 'both') return 'Normal + Reverse';
    if (award.kind === 'reverse') return 'Reverse';
    return 'Normal';
  }

  function awardWho(award) {
    if (!award) return '—';
    if (!award.claimed) return award.status || 'Unclaimed';
    const cell = award.cell ? cells().find(function (c) { return c.row_idx === award.cell.row && c.col_idx === award.cell.col; }) : null;
    return cell && cell.guest_initials ? cell.guest_initials : 'Claimed';
  }

  function awardNumbers(award, b) {
    if (!award || !award.cell || !Logic.boardHasDigits(b)) return '';
    const pair = Logic.cellDigitPairs(award.cell.row, award.cell.col, b.top_digits, b.left_digits, b.team_top, b.team_left, b.board_size);
    return pair ? pair.label : '';
  }

  function awardShareLine(award) {
    const share = Math.round(award.share * 1000) / 10;
    return share + '% of pot';
  }

  function earlierCellTags(payouts, inspectKey, row, col) {
    const tags = [];
    (payouts || []).forEach(function (period) {
      if (!period || period.pending || period.key === inspectKey) return;
      (period.awards || []).forEach(function (award) {
        if (!award.cell || award.cell.row !== row || award.cell.col !== col) return;
        tags.push(Logic.periodTag(period.key));
        if (award.kind === 'reverse' || award.kind === 'both') tags.push('REV');
      });
    });
    return tags;
  }

  function renderSquares(b, locked, winner, latest, claimed, payouts, inspectRow, inspectKey) {
    let html = '';
    if (b.scores && (b.scores.q1 || b.scores.half || b.scores.q3 || b.scores.final)) {
      html += '<div class="sq-quarters">';
      (payouts || []).forEach(function (row) {
        const sc = b.scores[row.key];
        const scored = Boolean(sc) && !row.pending;
        const selected = scored && inspectKey === row.key;
        const tag = scored ? 'button type="button" data-period="' + row.key + '"' : 'div';
        const close = scored ? 'button' : 'div';
        html += '<' + tag + ' class="sq-q' + (selected ? ' is-on' : '') + (row.key === 'final' ? ' is-final' : '') + '">' +
          '<span class="sq-q-top"><strong>' + escapeHtml(row.label) + '</strong>' +
          '<span>' + (sc ? (sc.top + '–' + sc.left) : 'Not scored yet') + '</span></span>';
        (row.awards || []).forEach(function (award) {
          html += '<div class="sq-award sq-award-' + award.kind + '">' +
            (award.kind === 'reverse' ? '<span class="sq-badge-rev">REV</span> ' : '') +
            '<div class="sq-award-who">' + escapeHtml(awardWho(award) + ' · ' + awardKindLabel(award)) + '</div>';
          const numbers = awardNumbers(award, b);
          if (numbers) html += '<div class="sq-award-nums">' + escapeHtml(numbers) + '</div>';
          html += '<div class="sq-award-share">' + escapeHtml(awardShareLine(award)) + '</div></div>';
        });
        if (selected) html += '<div class="sq-q-showing">Showing on board</div>';
        if (row.rolledIn) html += '<div class="sq-help">Includes rolled-over slice</div>';
        if (row.note && row.note !== 'Final includes overtime') html += '<div class="sq-help">' + escapeHtml(row.note) + '</div>';
        html += '</' + close + '>';
      });
      html += '</div>';
      html += '<p class="sq-help">Tap a period card to highlight its winning squares.</p>';
    }

    if (locked && Logic.boardHasDigits(b) && myClaimed().length) {
      html += '<p class="sq-help sq-pairs-label">Your winning numbers</p><div class="sq-pairs">';
      myClaimed().forEach(function (cell) {
        const pair = Logic.cellDigitPairs(cell.row_idx, cell.col_idx, b.top_digits, b.left_digits, b.team_top, b.team_left, b.board_size);
        if (pair) html += '<span class="sq-pair">' + escapeHtml(pair.label) + '</span>';
      });
      html += '</div>';
    }

    if (b.locked_at && Logic.boardHasDigits(b)) {
      html += '<p class="sq-help">Numbers locked ' + escapeHtml(formatLocal(b.locked_at)) + '</p>';
    }

    if (!locked && !isHost() && !state.selected.length) {
      html += '<div class="sq-guest-hint"><strong>Tap an open square to claim it.</strong>' +
        '<p class="sq-help">' + escapeHtml(Logic.claimLimitCopy(b.max_squares_per_guest)) + '</p></div>';
    }

    html += '<div class="sq-desktop-split"><div>' + renderGrid(b, winner, inspectRow, inspectKey, payouts);
    if (!state.fit) {
      html += '<p class="sq-help sq-zoom-hint">Swipe sideways or down to see every square. Fit shows the whole board.</p>';
    }
    if (b.reverse_enabled && latest) {
      html += '<div class="sq-legend">' +
        '<p>★ Normal winner: last digit of each team’s score.</p>' +
        '<p>REV Reverse winner: the two last digits swapped.</p>' +
        '<p>Small tags (Q1, H, Q3, F) mark earlier winning squares.</p></div>';
    }
    html += '</div>';
    html += '<aside class="sq-rail glass-panel">' + renderClaimPanel() + '</aside></div>';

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

  function renderGrid(b, winner, inspectRow, inspectKey, payouts) {
    const locked = b.status !== 'open' && b.top_digits && b.left_digits;
    const dims = Logic.boardDims(b.board_size);
    const reverseAward = inspectRow && (inspectRow.awards || []).find(function (award) {
      return award.kind === 'reverse' || award.kind === 'both';
    });
    const reverseCell = reverseAward && reverseAward.cell;
    let html = '<div class="sq-grid-wrap glass-chassis ' + (state.fit ? 'is-fit' : 'is-zoom') + (locked ? ' is-locked' : '') + '" data-cols="' + dims.cols + '"><div class="sq-axis-board">' +
      '<div class="sq-team-top">' + escapeHtml(b.team_top) + '</div>' +
      '<div class="sq-grid" data-cols="' + dims.cols + '" data-rows="' + dims.rows + '">';
    html += '<div class="sq-axis sq-axis-corner">' + escapeHtml(teamShort(b.team_left)) + '</div>';
    for (let c = 0; c < dims.cols; c++) {
      const label = Logic.axisHeaderLabel(b.top_digits, c, dims.cols, locked);
      const cross = (winner && winner.col === c) || (reverseCell && reverseCell.col === c);
      html += '<div class="sq-axis sq-axis-top' + (cross ? ' is-cross' : '') + (state.reveal ? ' is-reveal' : '') + '">' + escapeHtml(String(label)) + '</div>';
    }
    for (let r = 0; r < dims.rows; r++) {
      const rowLabel = Logic.axisHeaderLabel(b.left_digits, r, dims.rows, locked);
      const rowCross = (winner && winner.row === r) || (reverseCell && reverseCell.row === r);
      html += '<div class="sq-axis sq-axis-left' + (rowCross ? ' is-cross' : '') + (state.reveal ? ' is-reveal' : '') + '">' + escapeHtml(String(rowLabel)) + '</div>';
      for (let c = 0; c < dims.cols; c++) {
        const cell = cells().find(function (item) { return item.row_idx === r && item.col_idx === c; }) || {};
        const selected = state.selected.some(function (s) { return s.row === r && s.col === c; });
        const dim = state.spotlight && cell.claimed && !cell.mine;
        const win = winner && winner.row === r && winner.col === c;
        const rev = reverseCell && reverseCell.row === r && reverseCell.col === c && !(win && reverseAward && reverseAward.kind === 'both');
        const both = win && reverseAward && reverseAward.kind === 'both' && reverseCell.row === r && reverseCell.col === c;
        const cross = (winner && (winner.row === r || winner.col === c)) || (reverseCell && (reverseCell.row === r || reverseCell.col === c));
        const earlier = earlierCellTags(payouts, inspectKey, r, c);
        html += '<button type="button" class="sq-cell square-cell' +
          (cell.claimed ? ' is-claimed' : '') +
          (cell.mine ? ' is-mine' : '') +
          (selected ? ' is-selected' : '') +
          (dim ? ' is-dim' : '') +
          (win ? ' is-win' : '') +
          (rev ? ' is-rev' : '') +
          (both ? ' is-both' : '') +
          (cross && !win && !rev ? ' is-cross' : '') +
          '" data-row="' + r + '" data-col="' + c + '">' +
          '<span class="sq-cell-initials">' + escapeHtml(cell.guest_initials || '') + (win ? ' ★' : '') + '</span>' +
          (win && inspectRow && inspectRow.key === 'final' ? '<span class="sq-badge-final sq-badge-final-cell">FINAL</span>' : '') +
          (win && cell.mine ? '<span class="sq-badge-you">You</span>' : '') +
          (rev || both ? '<span class="sq-badge-rev">REV</span>' : '') +
          (earlier.length ? '<span class="sq-cell-tags">' + earlier.map(function (tag) {
            return '<span class="sq-cell-tag">' + escapeHtml(tag) + '</span>';
          }).join('') + '</span>' : '') +
          '</button>';
      }
    }
    html += '</div></div></div>';
    html += '<p class="sq-help">' + (locked ? 'Digits locked' : (b.status !== 'open' ? 'Claims frozen · digits not assigned yet' : 'Numbers randomize on lock')) + '</p>';
    return html;
  }

  function renderClaimPanel(opts) {
    const b = board();
    if (!b) return '';
    const mineSelected = (Boolean(state.releaseCell) && !state.selected.length) || (state.selected.length === 1 && cells().some(function (c) {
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
      return (opts && opts.hideTitle ? '' : '<h2>Edit square</h2>') +
        '<p class="sq-help">Host Mode · edit or assign this square</p>' +
        '<label class="sq-label">Name<input class="sq-host-name" value="' + escapeHtml(cell.guest_name || '') + '"></label>' +
        '<label class="sq-label">Initials<input class="sq-host-initials" maxlength="3" value="' + escapeHtml(cell.guest_initials || '') + '"></label>' +
        '<div class="sq-host-bar"><button class="sq-btn sq-btn-primary" data-act="host-edit">Save</button>' +
        '<button class="sq-btn sq-btn-danger" data-act="host-clear">Clear Square</button></div>';
    }
    if (kind === 'host-idle') {
      let idle = '<p class="sq-help">Host Mode · tap a square to edit or assign</p>';
      if ((b.status === 'final' || (b.scores && b.scores.final)) && b.unsold_rule !== 'host_keeps') {
        idle += '<p class="sq-help">Rollover: an unclaimed winning square’s share moves to the next period. If the Final square is unclaimed, the host keeps that share.</p>';
      }
      return idle;
    }
    if (state.identityEdit && !state.checkoutOpen && !state.hostCell && !state.releaseCell) {
      return renderCheckoutSheet(opts);
    }
    if (kind === 'frozen') {
      return '<p class="sq-help">Claims are frozen.</p>' +
        '<p>' + Logic.holdSquaresCopy(myClaimed().length) + '</p>' +
        (!Logic.boardHasDigits(b) ? '<p class="sq-help">Numbers appear when the host randomizes them.</p>' : '');
    }
    if (kind === 'guest-release' && state.releaseCell && !state.selected.length) {
      return '<p>Your square · ' + Logic.coordLabel(state.releaseCell.row, state.releaseCell.col) + '</p>' +
        '<button class="sq-btn sq-btn-danger" data-act="release">Release Square</button>';
    }
    if (state.checkoutOpen || state.identityEdit || (state.selected.length && window.innerWidth > 640)) {
      return renderCheckoutSheet(opts);
    }
    if (window.innerWidth > 640) {
      return renderGuestRailIdle();
    }
    return '<p class="sq-help">Tap open squares to select them, then confirm from the checkout bar.</p>';
  }

  function guestReady() {
    return Logic.isGuestIdentityConfirmed(state.guest);
  }

  function identityFields() {
    return '<label class="sq-label">Name<input class="sq-guest-name" value="' + escapeHtml(Logic.isPlaceholderGuestName(state.guest.name) ? '' : state.guest.name) + '"></label>' +
      '<label class="sq-label">Initials<input class="sq-guest-initials" maxlength="3" value="' + escapeHtml(Logic.isPlaceholderGuestName(state.guest.name) ? '' : (state.guest.initials || '')) + '"></label>';
  }

  function identityMatchesSaved() {
    if (!guestReady()) return false;
    const name = String(state.guest.name || '').trim();
    const initials = Logic.normalizeInitials(state.guest.initials || '');
    const savedName = String(state.guest.savedName || '').trim();
    const savedInitials = Logic.normalizeInitials(state.guest.savedInitials || '');
    return Boolean(name && initials && name === savedName && initials === savedInitials);
  }

  function identityDraftReady() {
    const name = String(state.guest.name || '').trim();
    const initials = Logic.normalizeInitials(state.guest.initials || '');
    return Boolean(name && initials && initials.length >= 2 && !Logic.isPlaceholderGuestName(name));
  }

  function saveNameButton(label) {
    const saved = identityMatchesSaved();
    const ready = identityDraftReady();
    if (saved) {
      return '<button class="sq-btn sq-btn-saved" data-act="save-identity" data-save-label="' + escapeHtml(label || 'Save name') + '" disabled>Saved</button>';
    }
    return '<button class="sq-btn sq-btn-primary" data-act="save-identity" data-save-label="' + escapeHtml(label || 'Save name') + '"' +
      (ready ? '' : ' disabled') + '>' + escapeHtml(label || 'Save name') + '</button>';
  }

  function syncSaveNameButton() {
    document.querySelectorAll('[data-act="save-identity"]').forEach(function (btn) {
      if (state.selected.length) return;
      const saved = identityMatchesSaved();
      const ready = identityDraftReady();
      btn.disabled = saved || !ready;
      btn.classList.toggle('sq-btn-saved', saved);
      btn.classList.toggle('sq-btn-primary', !saved);
      btn.textContent = saved ? 'Saved' : (btn.getAttribute('data-save-label') || 'Save name');
    });
  }

  function renderGuestRailIdle() {
    const b = board();
    return '<h2>Your squares</h2>' +
      '<p class="sq-help">Tap open squares to select them, then confirm here.</p>' +
      '<p class="sq-help">' + escapeHtml(Logic.claimLimitCopy(b && b.max_squares_per_guest)) + '</p>' +
      identityFields() +
      saveNameButton('Save name');
  }

  function prepareIdentityPrompt() {
    if (Logic.isPlaceholderGuestName(state.guest.name) || state.guest.confirmed === false) {
      if (Logic.isPlaceholderGuestName(state.guest.name)) {
        state.guest.name = '';
        state.guest.initials = '';
      }
    }
  }

  function openIdentityPrompt(action) {
    prepareIdentityPrompt();
    state.pendingAction = action || null;
    if (action === 'claim') {
      state.checkoutOpen = true;
      state.identityEdit = false;
    } else {
      state.identityEdit = true;
      state.checkoutOpen = false;
    }
    render();
  }

  function selectedCoordText() {
    return state.selected.map(function (item) {
      return Logic.coordLabel(item.row, item.col);
    }).join(' · ');
  }

  function renderCheckoutSheet(opts) {
    const n = state.selected.length;
    let html = '';
    if (state.identityEdit && !state.checkoutOpen) {
      if (!(opts && opts.hideTitle)) html += '<h2>' + (state.pendingAction === 'save-props' ? 'Your name' : 'Edit your name') + '</h2>';
    } else {
      if (!(opts && opts.hideTitle)) {
        html += '<h2>Confirm your squares</h2>';
      }
      html += '<p class="sq-help">' + escapeHtml(selectedCoordText()) + '</p>';
    }
    html += identityFields();
    if (!(opts && opts.hideTitle) && state.selected.length && !(state.identityEdit && !state.checkoutOpen)) {
      html += closeButton('clear-selection', 'Clear selection');
    }
    if (state.identityEdit && !state.checkoutOpen && !state.selected.length) {
      html += saveNameButton(state.pendingAction === 'save-props' ? 'Save Picks' : 'Save name');
    } else {
      const ready = identityDraftReady();
      html += '<button class="sq-btn sq-btn-primary" data-act="claim"' + (ready ? '' : ' disabled') + '>Confirm ' + n + ' Square' + (n === 1 ? '' : 's') + '</button>';
      if (n) html += '<button class="sq-btn sq-checkout-clear" data-act="clear-selection">Clear</button>';
    }
    return html;
  }

  function syncConfirmButton() {
    const ready = identityDraftReady();
    document.querySelectorAll('[data-act="claim"]').forEach(function (btn) {
      btn.disabled = !ready;
    });
  }

  function checkoutLabel() {
    const n = state.selected.length;
    if (guestReady()) return 'Confirm ' + n + ' Square' + (n === 1 ? '' : 's');
    return 'Continue (' + n + ')';
  }

  function checkoutSummary() {
    const n = state.selected.length;
    return n + ' square' + (n === 1 ? '' : 's') + ' selected';
  }

  function renderHostControls(b) {
    let html = '<div class="sq-card glass-panel" style="margin-top:16px"><h2>Host controls</h2><div class="sq-host-bar">';
    if (b.status === 'open') {
      html += '<button class="sq-btn" data-act="lock-only">Lock Only</button>';
      html += '<button class="sq-btn sq-btn-primary" data-act="lock-rand">Lock &amp; Randomize 0–9</button>';
      html += '<p class="sq-help">Freezes claims &amp; stamps draw time for all guests</p>';
    } else if (!Logic.boardHasDigits(b)) {
      html += '<button class="sq-btn sq-btn-primary" data-act="lock-rand">Randomize 0–9</button>';
      html += '<p class="sq-help">Claims are frozen. Randomize the digits so scores can pick a winning square.</p>';
    }
    html += '<button class="sq-btn" data-act="edit-scores">Edit Scores</button>';
    html += '<button class="sq-btn" data-act="sync-score">Sync Live Score</button>';
    html += '</div>';
    html += '<p class="sq-help">Board size: ' + Logic.normalizeBoardSize(b.board_size) + ' squares · locked after publish</p>';
    const rulesLocked = b.status !== 'open';
    html += '<label class="sq-toggle"><span><strong>Reverse Squares</strong><span class="sq-help">75% Normal / 25% Reverse</span></span>' +
      '<input type="checkbox" data-act="host-reverse"' + (b.reverse_enabled ? ' checked' : '') + (rulesLocked ? ' disabled' : '') + '></label>';
    html += '<div><div class="sq-help">Unsold-Square Rule</div><div class="sq-seg">' +
      '<button type="button" class="' + (b.unsold_rule !== 'host_keeps' ? 'is-on' : '') + '" data-act="host-unsold" data-unsold="rollover"' + (rulesLocked ? ' disabled' : '') + '>Rollover to next quarter</button>' +
      '<button type="button" class="' + (b.unsold_rule === 'host_keeps' ? 'is-on' : '') + '" data-act="host-unsold" data-unsold="host_keeps"' + (rulesLocked ? ' disabled' : '') + '>Unclaimed (Host keeps)</button>' +
      '</div></div>';
    if (rulesLocked) html += '<p class="sq-help">Payout rules stay as set when the board locked.</p>';
    html += '</div>';
    return html;
  }

  function pickedCount() {
    return PropsTpl.PROP_IDS.filter(function (id) { return state.propPicks[id]; }).length;
  }

  function readPropInputs() {
    document.querySelectorAll('[data-prop-input]').forEach(function (input) {
      const id = input.getAttribute('data-prop-input');
      state.propPicks[id] = input.value.trim();
    });
  }

  function renderPropCard(prop, grading) {
    const pick = state.propPicks[prop.id] || '';
    let html = '<div class="sq-prop sq-card" data-prop-card="' + prop.id + '"><h3>' + escapeHtml(prop.title) + '</h3>';
    if (prop.kind === 'number') {
      html += '<input class="sq-input" data-prop-input="' + prop.id + '" type="number" inputmode="numeric" min="' +
        prop.min + '" max="' + prop.max + '" placeholder="' + escapeHtml(prop.placeholder || '') + '" value="' + escapeHtml(pick) + '">';
    } else if (prop.kind === 'text') {
      html += '<input class="sq-input" data-prop-input="' + prop.id + '" type="text" maxlength="80" placeholder="' +
        escapeHtml(prop.placeholder || '') + '" value="' + escapeHtml(pick) + '">';
    } else {
      html += '<div class="sq-pick-tiles ' + PropsTpl.tileClass((prop.options || []).length) + '">';
      (prop.options || []).forEach(function (opt) {
        const on = pick === opt.id;
        html += '<button type="button" class="sq-pick-tile' + (on ? ' is-on' : '') + '" data-prop="' + prop.id + '" data-opt="' + opt.id + '">' +
          (opt.swatch ? '<span class="sq-swatch" style="background:' + opt.swatch + '"></span>' : '') +
          '<span>' + escapeHtml(opt.label) + '</span>' +
          (on ? '<span class="sq-pick-check" aria-hidden="true">✓</span>' : '') +
          '</button>';
      });
      html += '</div>';
    }
    html += '</div>';
    return html;
  }

  function renderProps() {
    const b = board();
    const locked = Boolean(b.props_locked_at);
    if (!locked) return renderPropsOpen(b);
    return renderPropsLive(b);
  }

  function renderPropsOpen(b) {
    const props = PropsTpl.labeledProps(b.team_top, b.team_left);
    const picked = PropsTpl.PROP_IDS.filter(function (id) { return state.propPicks[id]; }).length;
    const pct = Math.round((picked / PropsTpl.PROP_IDS.length) * 100);
    const pickCountLabel = (isHost() ? 'Picks on this sheet: ' : 'Your picks: ') + picked + ' / ' + PropsTpl.PROP_IDS.length;
    let html = '<div class="sq-props-head sq-card">' +
      '<div class="sq-props-progress-row"><strong>' + pickCountLabel + '</strong>' +
      '<span class="sq-help">The host locks props · ' + guestSubmitLabel(state.payload.prop_entries_count || 0) + '</span></div>' +
      '<div class="sq-props-progress" role="progressbar" aria-valuenow="' + picked + '" aria-valuemin="0" aria-valuemax="' + PropsTpl.PROP_IDS.length + '"><span style="width:' + pct + '%"></span></div>' +
      '<div class="sq-props-tabs">' + PropsTpl.SECTIONS.map(function (section) {
        return '<button type="button" class="sq-props-tab" data-prop-section="' + section.id + '">' + section.label + '</button>';
      }).join('') + '</div></div>';
    html += '<div class="sq-card sq-props-identity">' + identityFields() + '</div>';
    PropsTpl.SECTIONS.forEach(function (section) {
      html += '<h2 class="sq-props-section" id="sq-prop-' + section.id + '">' + section.label + '</h2>';
      html += '<div class="sq-props-grid">';
      props.filter(function (prop) { return prop.section === section.id; }).forEach(function (prop) {
        html += renderPropCard(prop, false);
      });
      html += '</div>';
    });
    html += '<div class="sq-sticky-bar sq-props-save glass-panel"><span>' + (isHost() ? 'Picks on this sheet: ' : 'Your picks: ') + picked + ' of ' + PropsTpl.PROP_IDS.length + '</span>' +
      '<button class="sq-btn sq-btn-primary" data-act="save-props">Save Picks</button></div>';
    if (isHost()) {
      html += '<div class="sq-host-bar"><button class="sq-btn" data-act="lock-props">Lock Props</button></div>';
    }
    return html;
  }

  function renderPropsLive(b) {
    const entries = state.payload.prop_entries || [];
    const ranked = Logic.rankPropEntries(entries, b.prop_results || {}, b.scores || {});
    const myEntry = entries.find(function (e) { return e.guest_token === state.guest.token; });
    const myPicks = (myEntry && myEntry.picks) || state.propPicks || {};
    const hasPicks = Object.keys(myPicks).some(function (id) { return myPicks[id]; });
    const mine = ranked.find(function (row) { return row.guest_token === state.guest.token; });
    const graded = Logic.scoreProps(
      myPicks,
      b.prop_results || {},
      { entries: entries, guestToken: state.guest.token }
    );
    let rankLine = 'No picks';
    if (hasPicks && !graded.graded) rankLine = 'Rank — · ' + graded.graded + ' of ' + Logic.PROP_IDS.length + ' graded';
    else if (hasPicks) rankLine = 'Rank ' + Logic.rankOrdinal(mine && mine.rank) + ' · ' + graded.graded + ' of ' + Logic.PROP_IDS.length + ' graded';
    let html = '<p class="sq-help">Props locked by the host · ' + guestSubmitLabel(state.payload.prop_entries_count || entries.length || 0) + '</p>' +
      '<div class="sq-card"><h2>Your Score</h2><p>' + graded.correct + ' / ' + Logic.PROP_IDS.length + '</p>' +
      '<p class="sq-help">' + escapeHtml(rankLine) + '</p></div>';

    if (isHost()) {
      const n = Logic.PROP_IDS.filter(function (id) { return b.prop_results && b.prop_results[id]; }).length;
      html += '<div class="sq-card"><p>Official Super Bowl LXI Results · ' + n + ' of ' + Logic.PROP_IDS.length + ' graded · Manual overrides always win</p>' +
        '<div class="sq-host-bar"><button class="sq-btn" data-act="sync-official">Sync Official Results</button></div></div>';
    }

    html += '<h2>Party Leaderboard</h2><div class="sq-leader">';
    ranked.forEach(function (row) {
      html += '<div class="sq-leader-row' + (row.guest_token === state.guest.token ? ' is-me' : '') + (row.rank === 1 ? ' is-first' : '') + '">' +
        '<span>' + rankLabel(row.rank) + ' · ' + escapeHtml(row.guest_token === state.guest.token ? 'You' : row.guest_name) + '</span>' +
        '<span>' + row.correct + ' / ' + Logic.PROP_IDS.length + (row.marginDiff != null ? ' · margin ' + row.marginDiff : '') + '</span></div>';
    });
    html += '</div>';

    html += '<h2>Graded Props</h2><div class="sq-props-grid">';
    const props = PropsTpl.labeledProps(b.team_top, b.team_left);
    graded.breakdown.forEach(function (row) {
      const prop = props.find(function (p) { return p.id === row.id; });
      const pickLabel = prop.kind === 'choice'
        ? (PropsTpl.optionLabel(row.id, row.pick, b.team_top, b.team_left) || '—')
        : (row.pick || '—');
      const actualLabel = prop.kind === 'choice'
        ? PropsTpl.optionLabel(row.id, row.actual, b.team_top, b.team_left)
        : Logic.propAnswerLabel(row.id, row.actual);
      const unpicked = row.state === 'unpicked' || (!row.pick && row.state !== 'pending' && row.state !== 'correct');
      const cardState = row.state === 'correct' ? ' is-correct' : unpicked ? ' is-unpicked' : row.state === 'missed' ? ' is-missed' : '';
      let badge = '<span class="sq-grade-badge">Pending</span>';
      if (row.state === 'correct') badge = '<span class="sq-grade-badge is-correct">✓ Correct</span>';
      else if (unpicked) badge = '<span class="sq-grade-badge is-unpicked">No pick · Answer: ' + escapeHtml(actualLabel || '—') + '</span>';
      else if (row.state === 'missed') badge = '<span class="sq-grade-badge is-missed">× Missed</span>';
      html += '<div class="sq-card sq-prop' + cardState + '"><h3>' + escapeHtml(prop.title) + '</h3>' +
        '<p>Your pick: ' + escapeHtml(pickLabel) + '</p>' +
        '<p class="sq-grade-line">' + badge + (row.state === 'correct' || row.state === 'missed' ? (actualLabel ? ' · ' + escapeHtml(actualLabel) : '') : '') + '</p>';
      if (isHost() && prop.kind === 'choice') {
        html += '<div class="sq-pick-tiles ' + PropsTpl.tileClass(prop.options.length) + '">';
        prop.options.forEach(function (opt) {
          const on = b.prop_results && b.prop_results[row.id] === opt.id;
          html += '<button type="button" class="sq-pick-tile' + (on ? ' is-on' : '') + '" data-grade="' + row.id + '" data-opt="' + opt.id + '">' +
            (opt.swatch ? '<span class="sq-swatch" style="background:' + opt.swatch + '"></span>' : '') +
            '<span>' + escapeHtml(opt.label) + '</span></button>';
        });
        html += '</div>';
      }
      if (isHost() && prop.kind === 'number') {
        html += '<input class="sq-input" data-grade-number="' + row.id + '" type="number" inputmode="numeric" min="' +
          prop.min + '" max="' + prop.max + '" value="' + escapeHtml(row.actual || '') + '">' +
          '<button class="sq-btn" data-act="grade-number" data-prop="' + row.id + '">Save result</button>';
      }
      if (isHost() && prop.kind === 'text') {
        html += '<div class="sq-bonus-list">';
        entries.forEach(function (entry) {
          const call = entry.picks && entry.picks.bold_halftime_call;
          if (!call) return;
          const awarded = b.prop_results && b.prop_results.bold_halftime_awards && b.prop_results.bold_halftime_awards[entry.guest_token];
          html += '<div class="sq-bonus-row"><span>' + escapeHtml(entry.guest_name) + ': ' + escapeHtml(call) + '</span>' +
            '<button type="button" class="sq-btn' + (awarded ? ' sq-btn-primary' : '') + '" data-award="' + escapeHtml(entry.guest_token) + '">' +
            (awarded ? 'Bonus awarded' : 'Award bonus') + '</button></div>';
        });
        html += '</div>';
      }
      html += '</div>';
    });
    html += '</div>';
    return html;
  }

  function renderLayer() {
    const layer = document.getElementById('sq-layer');
    let html = '';

    const guestCheckout = window.innerWidth <= 640 && state.view === 'board' && board() && state.tab === 'squares' && !isHost()
      && board().status === 'open' && state.selected.length > 0 && !state.checkoutOpen && !state.releaseCell;
    const identityLayer = Boolean(state.checkoutOpen || state.identityEdit);
    const sheetOpen = window.innerWidth <= 640 && state.view === 'board' && board() && (
      (state.tab === 'squares' && (
        state.hostCell ||
        state.releaseCell ||
        state.checkoutOpen ||
        state.identityEdit
      )) ||
      (state.tab === 'props' && identityLayer)
    );
    const identityModalOpen = window.innerWidth > 640 && state.view === 'board' && board() &&
      state.tab === 'props' && identityLayer;
    document.body.classList.toggle('sq-sheet-open', Boolean(sheetOpen));
    document.body.classList.toggle('sq-checkout-open', Boolean(guestCheckout));
    if (guestCheckout) {
      html += '<div class="sq-sticky-bar sq-checkout-bar glass-panel--cyan">' +
        '<div class="sq-checkout-inner">' +
          '<span class="sq-checkout-count">' + escapeHtml(checkoutSummary()) + '</span>' +
          '<div class="sq-checkout-actions">' +
            '<button class="sq-btn sq-checkout-clear" data-act="clear-selection">Clear</button>' +
            '<button class="sq-btn sq-btn-primary sq-checkout-cta" data-act="checkout">' + escapeHtml(checkoutLabel()) + '</button>' +
          '</div>' +
        '</div>' +
      '</div>';
    }
    if (sheetOpen) {
      const releaseOnly = Boolean(state.releaseCell) && !state.selected.length && !state.checkoutOpen && !state.identityEdit && !state.hostCell;
      html += '<div class="sq-overlay sq-sheet-overlay' + (releaseOnly ? ' sq-release-overlay' : '') + '">' +
        '<div class="sq-sheet glass-panel" data-stop="1">' + layerHeader(sheetTitle(), 'close-sheet') +
        renderClaimPanel({ hideTitle: true }) + '</div></div>';
    }
    if (identityModalOpen) {
      html += '<div class="sq-overlay">' +
        '<div class="sq-modal glass-panel" data-stop="1">' + layerHeader(sheetTitle(), 'close-modal') +
        renderCheckoutSheet({ hideTitle: true }) + '</div></div>';
    }

    if (state.modal === 'publish') html += renderPublishModal();
    if (state.modal === 'boards') html += renderBoardsDrawer();
    if (state.modal === 'scores') html += renderScoresModal();
    if (state.modal === 'login-needed') html += renderLoginNeeded();

    if (state.runtime && state.runtime.sandbox && !state.sandboxHidden && state.sandboxOpen) {
      html += '<div class="sq-overlay sq-sandbox-overlay"></div>' +
        '<div class="sq-sandbox glass-panel is-open">' +
        layerHeader('Sandbox', 'sandbox-toggle') +
        '<button class="sq-btn" data-act="sandbox-role">' + (state.sandboxGuestMode ? 'Return to Host Mode' : 'Simulate Guest') + '</button>' +
        '<button class="sq-btn" data-act="sandbox-seed">Seed Sample Party</button>' +
        '<button class="sq-btn" data-act="sandbox-size-50">Create 50-square board</button>' +
        '<button class="sq-btn" data-act="sandbox-size-25">Create 25-square board</button>' +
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
      return '<div class="sq-overlay"><div class="sq-modal glass-panel" data-stop="1">' +
        layerHeader('Check your email', 'close-modal') +
        '<p class="sq-help">Confirm your Booki account — your board draft is saved and will publish automatically when you click the link</p>' +
        '<p class="sq-subhead">' + escapeHtml(state.confirmEmail) + '</p>' +
        '<button class="sq-btn sq-btn-primary" data-act="resend">Resend confirmation email</button>' +
        '<button class="sq-btn" data-act="switch-login">Log in</button>' +
        (state.runtime.sandbox ? '<button class="sq-btn" data-act="sandbox-finish-confirm">Simulate email confirm</button>' : '') +
        '</div></div>';
    }
    return '<div class="sq-overlay"><div class="sq-modal glass-panel" data-stop="1">' +
      layerHeader('Publish your board', 'close-modal') +
      '<p class="sq-subhead">' + escapeHtml(d.title) + ' · Hosted by ' + escapeHtml(name) + '</p>' +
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
    let html = '<div class="sq-overlay"><aside class="sq-drawer glass-panel" data-stop="1">' +
      layerHeader('My boards', 'close-modal');
    if (!state.myBoards.length) html += '<p class="sq-help">No boards yet.</p>';
    state.myBoards.forEach(function (row) {
      const status = row.status === 'final' ? 'Final' : row.status === 'locked' ? 'Locked' : 'Open';
      html += '<div class="sq-board-item"><strong>' + escapeHtml(row.title) + '</strong>' +
        '<span class="sq-help">' + status + ' · ' + (row.claimed_count || 0) + '/' + Logic.normalizeBoardSize(row.board_size) + '</span>' +
        '<div class="sq-host-bar"><a class="sq-btn" href="' + boardHref(row.slug) + '">Open</a>' +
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
    return '<div class="sq-overlay"><div class="sq-modal glass-panel" data-stop="1">' +
      layerHeader('Edit scores', 'close-modal') +
      pair('q1', 'Q1') + pair('half', 'Halftime') + pair('q3', 'Q3') + pair('final', 'Final') +
      '<p class="sq-help">Final includes overtime</p>' +
      '<button class="sq-btn sq-btn-primary" data-act="save-scores">Save scores</button></div></div>';
  }

  function renderLoginNeeded() {
    return '<div class="sq-overlay"><div class="sq-modal glass-panel" data-stop="1">' +
      layerHeader('Log in to see My boards', 'close-modal') +
      '<button class="sq-btn sq-btn-primary" data-act="open-publish-login">Log in</button></div></div>';
  }

  function closeButton(act, label) {
    return '<button type="button" class="sq-close" data-act="' + act + '" aria-label="' + escapeHtml(label || 'Close') + '">' +
      '<svg width="18" height="18" viewBox="0 0 18 18" aria-hidden="true">' +
      '<path d="M4.5 4.5L13.5 13.5" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"></path>' +
      '<path d="M13.5 4.5L4.5 13.5" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"></path>' +
      '</svg></button>';
  }

  function layerHeader(title, act) {
    return '<div class="sq-layer-head"><h2>' + escapeHtml(title) + '</h2>' + closeButton(act) + '</div>';
  }

  function sheetTitle() {
    if (state.identityEdit && !state.checkoutOpen) {
      return state.pendingAction === 'save-props' ? 'Your name' : 'Edit your name';
    }
    if (state.checkoutOpen) return 'Confirm your squares';
    if (state.hostCell) return 'Edit square';
    if (state.releaseCell) return 'Your square';
    return 'Squares';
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
      state.pendingAction = null;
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
    return Logic.rankOrdinal(rank);
  }

  function readCreateForm() {
    const form = document.getElementById('sq-create-form');
    if (!form) return;
    if (form.title) state.draft.title = form.title.value.trim() || 'Super Bowl LXI Party';
    if (form.team_top) state.draft.team_top = form.team_top.value.trim() || 'AFC Champ';
    if (form.team_left) state.draft.team_left = form.team_left.value.trim() || 'NFC Champ';
    if (form.group_note) state.draft.group_note = form.group_note.value.trim();
  }

  function readGuestIdentityFields() {
    const nameInput = visibleField('.sq-guest-name');
    const initInput = visibleField('.sq-guest-initials');
    if (nameInput) state.guest.name = nameInput.value.trim();
    if (initInput) state.guest.initials = Logic.normalizeInitials(initInput.value) || Logic.deriveInitials(state.guest.name);
    if (Logic.isPlaceholderGuestName(state.guest.name)) return false;
    if (!state.guest.initials || state.guest.initials.length < 2) return false;
    return true;
  }

  async function persistGuestIdentity() {
    if (!readGuestIdentityFields()) {
      toast('Enter your name and 2–3 initials');
      return false;
    }
    if (state.slug && state.runtime && state.runtime.api && state.runtime.api.updateGuestIdentity) {
      const res = await state.runtime.api.updateGuestIdentity(state.slug, {
        guest_token: state.guest.token,
        guest_name: state.guest.name,
        guest_initials: state.guest.initials,
      });
      if (res.status >= 400) {
        toast((res.data && (res.data.message || res.data.error)) || 'Could not update your name');
        return false;
      }
    }
    state.guest.confirmed = true;
    state.guest.savedName = state.guest.name;
    state.guest.savedInitials = state.guest.initials;
    saveGuest();
    return true;
  }

  async function savePropsPicks() {
    readPropInputs();
    state.tiebreaker = state.propPicks.exact_combined_final || state.tiebreaker;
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

  async function onClaim() {
    if (isHost()) return;
    if (!guestReady()) {
      if (!(await persistGuestIdentity())) return;
    } else {
      readGuestIdentityFields();
      if (!guestReady()) { toast('Enter your name and 2–3 initials'); return; }
      saveGuest();
    }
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
      persistPendingSelection();
      state.checkoutOpen = false;
      await refreshBoard();
      return;
    }
    if (res.status >= 400) {
      toast((res.data && (res.data.message || res.data.error)) || 'Could not claim');
      return;
    }
    state.selected = [];
    persistPendingSelection();
    state.checkoutOpen = false;
    state.pendingAction = null;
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
      window.location.href = boardHref(slug);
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
    window.location.href = boardHref(slug);
  }

  document.addEventListener('click', async function (event) {
    const stop = event.target.closest('[data-stop]');
    const actEl = event.target.closest('[data-act]');
    const cellEl = event.target.closest('.sq-cell');
    const periodEl = event.target.closest('[data-period]');
    const tabEl = event.target.closest('[data-tab]');
    const pillMax = event.target.closest('[data-max]');
    const sizeEl = event.target.closest('[data-size]');
    const unsoldEl = event.target.closest('[data-unsold]');
    const propEl = event.target.closest('[data-prop]');
    const gradeEl = event.target.closest('[data-grade]');
    const copyEl = event.target.closest('[data-copy]');
    const noteEl = event.target.closest('[data-note]');

    if ((event.target.classList.contains('sq-overlay') || event.target.classList.contains('sq-sandbox-overlay')) && !stop) {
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

    if (sizeEl && state.view === 'create') {
      state.draft.board_size = Logic.normalizeBoardSize(sizeEl.getAttribute('data-size'));
      readCreateForm();
      render();
      return;
    }

    if (unsoldEl && state.view === 'create') {
      state.draft.unsold_rule = unsoldEl.getAttribute('data-unsold') === 'host_keeps' ? 'host_keeps' : 'rollover';
      readCreateForm();
      render();
      return;
    }

    if (noteEl && state.view === 'create') {
      state.draft.group_note = noteEl.getAttribute('data-note') || '';
      readCreateForm();
      state.draft.group_note = noteEl.getAttribute('data-note') || '';
      render();
      return;
    }

    if (periodEl && state.view === 'board') {
      const key = periodEl.getAttribute('data-period');
      const latest = Logic.latestScoredQuarter(board() && board().scores);
      state.selectedPeriod = (state.selectedPeriod === key || (!state.selectedPeriod && key === latest)) ? null : key;
      if (state.selectedPeriod === latest) state.selectedPeriod = null;
      render();
      return;
    }

    if (tabEl) {
      state.tab = tabEl.getAttribute('data-tab');
      render();
      return;
    }

    if (propEl) {
      readPropInputs();
      state.propPicks[propEl.getAttribute('data-prop')] = propEl.getAttribute('data-opt');
      render();
      return;
    }

    const sectionEl = event.target.closest('[data-prop-section]');
    if (sectionEl) {
      const target = document.getElementById('sq-prop-' + sectionEl.getAttribute('data-prop-section'));
      if (target) target.scrollIntoView({ behavior: 'smooth', block: 'start' });
      return;
    }

    const awardEl = event.target.closest('[data-award]');
    if (awardEl && isHost()) {
      const token = awardEl.getAttribute('data-award');
      const awarded = !(board().prop_results && board().prop_results.bold_halftime_awards && board().prop_results.bold_halftime_awards[token]);
      await state.runtime.api.hostPropsGrade(state.slug, { prop_id: 'bold_halftime_call', award_guest_token: token, awarded: awarded });
      await refreshBoard();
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
        renderBoardKeepingScroll();
        return;
      }
      if (board().status !== 'open') return;
      if (cell.mine) {
        const nextMine = Logic.applyGuestSquareTap(state, { row: row, col: col, mine: true, claimed: true });
        state.releaseCell = nextMine.releaseCell;
        state.selected = nextMine.selected;
        state.checkoutOpen = false;
        persistPendingSelection();
        renderBoardKeepingScroll();
        return;
      }
      if (cell.claimed) return;
      const already = state.selected.some(function (s) { return s.row === row && s.col === col; });
      if (!already) {
        const remaining = Logic.remainingAllowance(board().max_squares_per_guest, myClaimed().length);
        if (state.selected.length >= remaining) {
          toast('This board allows ' + board().max_squares_per_guest + ' squares per guest.');
          return;
        }
      }
      const nextOpen = Logic.applyGuestSquareTap(state, { row: row, col: col, mine: false, claimed: false });
      state.releaseCell = nextOpen.releaseCell;
      state.selected = nextOpen.selected;
      state.checkoutOpen = false;
      persistPendingSelection();
      renderBoardKeepingScroll();
      return;
    }

    if (!actEl) return;
    if (actEl.classList.contains('sq-overlay') && stop) return;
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
    if (act === 'clear-selection') { state.selected = []; state.releaseCell = null; persistPendingSelection(); render(); }
    if (act === 'checkout') {
      if (guestReady()) onClaim();
      else openIdentityPrompt('claim');
    }
    if (act === 'edit-identity') { state.identityEdit = true; state.pendingAction = null; render(); }
    if (act === 'save-identity') {
      const pending = state.pendingAction;
      if (!(await persistGuestIdentity())) return;
      state.identityEdit = false;
      state.pendingAction = null;
      toast('Name saved');
      if (pending === 'save-props') {
        await savePropsPicks();
        return;
      }
      await refreshBoard();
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
      if (res.status >= 400) toast((res.data && (res.data.message || res.data.error)) || 'Could not lock');
      state.reveal = act === 'lock-rand' && res.status < 400;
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
      if (!(await persistGuestIdentity())) return;
      render();
    }
    if (act === 'save-props') {
      readPropInputs();
      if (visibleField('.sq-guest-name')) {
        if (!(await persistGuestIdentity())) return;
      } else if (!guestReady()) {
        openIdentityPrompt('save-props');
        return;
      }
      await savePropsPicks();
    }
    if (act === 'grade-number' && isHost()) {
      const propId = actEl.getAttribute('data-prop');
      const input = document.querySelector('[data-grade-number="' + propId + '"]');
      await state.runtime.api.hostPropsGrade(state.slug, { prop_id: propId, value: input ? input.value : '' });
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
    if (act === 'toggle-customize') {
      readCreateForm();
      state.customizeOpen = !state.customizeOpen;
      render();
      return;
    }
    if (act === 'toggle-reverse' && state.view === 'create') {
      readCreateForm();
      state.draft.reverse_enabled = !state.draft.reverse_enabled;
      render();
      return;
    }
    if (act === 'toggle-props' && state.view === 'create') {
      readCreateForm();
      state.draft.include_party_props = !state.draft.include_party_props;
      render();
      return;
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
      persistPendingSelection();
      state.hostCell = null;
      if (state.sandboxGuestMode) {
        if (state.runtime.auth.restoreHostSession) await state.runtime.auth.restoreHostSession();
        state.session = await state.runtime.auth.getSession();
        state.sandboxGuestMode = false;
        localStorage.removeItem('booki_squares_sandbox_guest_mode');
        toast('Returned to Host Mode');
      } else {
        if (state.runtime.auth.stashHostSession) await state.runtime.auth.stashHostSession();
        const placeholderNum = Math.floor(Math.random() * 90 + 10);
        state.guest = {
          token: uuid(),
          name: 'Guest ' + placeholderNum,
          initials: 'G' + String(placeholderNum).slice(-2),
          confirmed: false,
        };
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
      window.location.href = boardHref(seeded.slug);
    }
    if (act === 'sandbox-size-50' || act === 'sandbox-size-25') {
      const size = act === 'sandbox-size-25' ? 25 : 50;
      if (!state.session || state.session.pending) {
        await state.runtime.auth.signIn({ email: 'host@example.com', password: 'sandbox' });
        state.session = await state.runtime.auth.getSession();
      }
      const created = await state.runtime.api.createBoard({
        title: size + '-Square Party',
        team_top: 'AFC Champ',
        team_left: 'NFC Champ',
        board_size: size,
        reverse_enabled: false,
        unsold_rule: 'rollover',
        include_party_props: true,
        host_display_name: 'Host',
      });
      if (created.status < 400) {
        window.location.href = boardHref(created.data.slug);
      }
    }
    if (act === 'host-reverse' && isHost()) {
      if (board().status !== 'open') return;
      await state.runtime.api.hostSettings(state.slug, { reverse_enabled: !board().reverse_enabled });
      await refreshBoard();
    }
    if (act === 'host-unsold' && isHost()) {
      if (board().status !== 'open') return;
      const rule = (event.target.closest('[data-unsold]') || {}).getAttribute
        ? event.target.closest('[data-unsold]').getAttribute('data-unsold')
        : 'rollover';
      await state.runtime.api.hostSettings(state.slug, { unsold_rule: rule });
      await refreshBoard();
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
    if (event.key !== 'Escape') return;
    if (state.selected.length) {
      state.selected = [];
      state.releaseCell = null;
      state.checkoutOpen = false;
      persistPendingSelection();
      render();
      return;
    }
    dismissOpenLayers();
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
      syncSaveNameButton();
      syncConfirmButton();
    }
    if (event.target && event.target.classList.contains('sq-guest-initials')) {
      event.target.dataset.auto = '0';
      state.guest.initials = Logic.normalizeInitials(event.target.value);
      saveGuest();
      syncSaveNameButton();
      syncConfirmButton();
    }
    if (event.target && event.target.getAttribute && event.target.getAttribute('data-prop-input')) {
      state.propPicks[event.target.getAttribute('data-prop-input')] = event.target.value;
    }
  });

  boot().catch(function (err) {
    document.getElementById('sq-main').innerHTML = '<div class="sq-card"><p>Could not start Squares.</p></div>';
    console.error(err);
  });
})();
