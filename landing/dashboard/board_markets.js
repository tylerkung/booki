/**
 * Which main line the board shows when the table holds more than one.
 *
 * sync_games used to insert a new spread every time the number moved and
 * leave the old row bettable. The board query has no ORDER BY, so
 * playerMarketsByEvent kept whichever row arrived last — on Colts @ Texans
 * that was +11.5 from 08:00Z while +12.5 from 20:00Z was already stored.
 * submit_bets then refused the click: the row trailed its sibling.
 *
 * The featured row is the newest bettable one. An unbettable row is a line
 * the ingest has retired; a later updated_at on it (the retire write itself
 * bumps the timestamp) must not put it back on the board. Moneyline, spread
 * and total all go through here. Alternate lines are a different type and
 * are not collapsed.
 *
 * Loaded as a classic script before dashboard.js. The exports at the bottom
 * exist so node can require this file in tests; browsers have no `module`.
 */
function pickFeaturedMarket(current, incoming) {
    if (!incoming) return current || null;
    if (!current) return incoming;
    var currentOff = current.bettable === false;
    var incomingOff = incoming.bettable === false;
    if (currentOff !== incomingOff) return incomingOff ? current : incoming;
    var currentAt = Date.parse(current.updated_at || '') || 0;
    var incomingAt = Date.parse(incoming.updated_at || '') || 0;
    if (incomingAt !== currentAt) return incomingAt > currentAt ? incoming : current;
    return current;
}

/**
 * The market to store for one event and type. Unbettable rows are not shown:
 * with only those left, the cell is empty (an em dash) rather than a line
 * the server will refuse.
 */
function preferBoardMarket(current, incoming) {
    var pick = pickFeaturedMarket(current, incoming);
    if (!pick || pick.bettable === false) {
        return current && current.bettable !== false ? current : null;
    }
    return pick;
}

/** The one main line of `type` to render, or [] when none is bettable. */
function featuredMainList(markets, type) {
    var best = null;
    var list = markets || [];
    for (var i = 0; i < list.length; i++) {
        if (!list[i] || list[i].type !== type) continue;
        best = preferBoardMarket(best, list[i]);
    }
    return best ? [best] : [];
}

/**
 * What a failed submit does to the slip.
 *
 * clearSlip is always false. The previous handler treated
 * line_no_longer_offered as a stale board, toasted, then emptied the slip
 * and hid the panel in the same turn. The toast's enter transition was
 * interrupted by that re-render, so the first failure looked like the slip
 * had vanished on its own. The pick stays so the member can remove it and
 * add the line the board is now showing. refreshBoard is still true for the
 * errors that mean the rows on screen are not the ones the server will take.
 */
function isStaleBoardErrorMessage(raw) {
    var msg = String(raw || '');
    return /^Events? not found/.test(msg) ||
        /^Market not found/.test(msg) ||
        msg === 'line_no_longer_offered' ||
        msg === 'Market has no price';
}

// A retired or off-board line. Prod says "This market is not available to
// bet"; the new submits say market_not_bettable or off_the_board.
function isOffBoardSlipError(raw) {
    var msg = String(raw || '');
    return msg === 'off_the_board' ||
        msg === 'market_not_bettable' ||
        msg === 'This market is not available to bet';
}

// submittedSlipIndexes[failed.index] is the slip index of that posted pick.
// Only off-board failures are marked. A moved line is a confirmation, not this.
function slipLegsToMarkOffBoard(submittedSlipIndexes, failed) {
    var out = [];
    var rows = failed || [];
    for (var i = 0; i < rows.length; i++) {
        var row = rows[i];
        if (!row || !isOffBoardSlipError(row.error)) continue;
        if (typeof row.index !== 'number') continue;
        var slipIndex = submittedSlipIndexes[row.index];
        if (slipIndex != null) out.push(slipIndex);
    }
    return out;
}

function submitFailureDisposition(raw) {
    var msg = String(raw || '');
    var offBoard = isOffBoardSlipError(msg);
    return {
        clearSlip: false,
        refreshBoard: isStaleBoardErrorMessage(msg) || offBoard,
        markOffBoard: offBoard,
    };
}

/**
 * A moneyline the board will not offer.
 *
 * Missing, retired, either side worse than -10000, or last written more than
 * 18 hours ago. -10000 itself stays. A pick'em (-110/-110, -105/-115) stays.
 * The same numbers live in supabase/functions/_shared/h2h.ts. The test checks
 * they match.
 */
var OFF_BOARD_AMERICAN = -10000;
var MONEYLINE_MAX_AGE_MS = 18 * 60 * 60 * 1000;
var OFF_BOARD_LABEL = 'Off the board';

function moneylinePriceOffBoard(price) {
    // Null, missing, and NaN are off the board, same as a number worse than
    // -10000. Matches isOffBoardAmerican in h2h.ts.
    return typeof price !== 'number' || !isFinite(price) || price < OFF_BOARD_AMERICAN;
}

function moneylineMarketOnBoard(market, nowMs) {
    if (!market || market.bettable === false) return false;
    if (moneylinePriceOffBoard(market.odds_a) || moneylinePriceOffBoard(market.odds_b)) return false;
    var at = Date.parse(market.updated_at || '');
    if (!isFinite(at)) return false;
    var now = typeof nowMs === 'number' ? nowMs : Date.now();
    return now - at <= MONEYLINE_MAX_AGE_MS;
}

/**
 * Fold a fighter or team name so "Vladimír Lengál" and "Vladimir Lengal"
 * compare as the same person. Accents are the only difference that should
 * disappear: a different spelling is a different fighter.
 */
function foldMoneylineName(raw) {
    return String(raw || '')
        .normalize('NFD')
        .replace(/[\u0300-\u036f]/g, '')
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, ' ')
        .trim();
}

function moneylineNamesMatch(a, b) {
    var left = foldMoneylineName(a);
    var right = foldMoneylineName(b);
    return !!(left && right && left === right);
}

/**
 * The moneyline price and side letter that belong to one fighter.
 *
 * The board used to put odds_a on the away row and submit 'a' for that tap.
 * That is only right when markets.side_a is the away fighter. UFC rows exist
 * with the home fighter in side_a (Gokhan Aksu at +115 while Ivan Buchinger
 * is the away name), so the away row showed the home price and a tap stored
 * the other fighter. Detail already labels side_a / side_b, which is why the
 * two pages disagreed.
 *
 * Match the fighter to side_a or side_b and return that side's price and
 * letter. When neither name matches, keep the old away='a' / home='b' map
 * so a bout whose sides already follow away/home still displays as today.
 */
function boardMoneylineForTeam(event, market, which) {
    var home = which === 'home';
    var fighter = home
        ? ((event && event.home_team) || 'Home')
        : ((event && event.away_team) || 'Away');
    var fallbackIndicator = home ? 'b' : 'a';
    var fallbackOdds = market ? (home ? market.odds_b : market.odds_a) : null;
    var fallbackSide = market
        ? ((home ? market.side_b : market.side_a) || fighter)
        : fighter;
    var fallback = {
        indicator: fallbackIndicator,
        odds: fallbackOdds,
        side: fallbackSide,
        label: fighter + ' ML',
        fighter: fighter,
    };
    if (!market) return fallback;

    var aHits = moneylineNamesMatch(market.side_a, fighter);
    var bHits = moneylineNamesMatch(market.side_b, fighter);
    if (aHits && !bHits) {
        return {
            indicator: 'a',
            odds: market.odds_a,
            side: market.side_a,
            label: fighter + ' ML',
            fighter: fighter,
        };
    }
    if (bHits && !aHits) {
        return {
            indicator: 'b',
            odds: market.odds_b,
            side: market.side_b,
            label: fighter + ' ML',
            fighter: fighter,
        };
    }
    return fallback;
}

/**
 * Moneyline buttons in the event's listed order.
 *
 * The first name on the event (away_team) is first and, on a wide screen,
 * on the left. The second name (home_team) is second and on the right.
 * Each entry still carries the price and side letter that belong to that
 * fighter, so swapping positions does not swap prices. Totals are not
 * ordered here: Over and Under are not fighter names.
 */
function orderedMoneylineSides(event, market) {
    return [
        boardMoneylineForTeam(event, market, 'away'),
        boardMoneylineForTeam(event, market, 'home'),
    ];
}

/**
 * The number in the league header. Games only.
 *
 * leagueGroup.events also holds the championship outright, which made NFL,
 * NCAAF, NBA, NCAAB and NHL read one high. The futures block still renders
 * from leagueGroup.outrights. This count does not decide that.
 */
function leagueHeaderCount(group) {
    if (!group || !group.games) return 0;
    return group.games.length;
}

/**
 * Search on the games board waits this long after the last keystroke before
 * asking for lines. Short enough that a paused query fills in, long enough
 * that "Iowa" is one request.
 */
var BOARD_SEARCH_DEBOUNCE_MS = 280;

/**
 * How many times one prefetch may walk the board. A resolved row with no
 * posted line drops out of the window and the next kickoff takes its place;
 * each pass fetches that new window. Eight passes covers a deep search
 * without chasing an entire unpriced slate.
 */
var BOARD_MARKET_FETCH_PASSES = 8;

/** A non-empty query is an active search. The filter uses the same test. */
function showMoreStaysOnBoard(search) {
    return String(search || '').length > 0;
}

/**
 * Games drawn for one league. The cap is the board's "Show More" fold.
 * Expanding a league (Show More while a search is active) draws every game
 * in the group.
 */
function selectVisibleLeagueGames(games, opts) {
    var list = games || [];
    var rows = (opts && opts.rowsPerLeague) || 3;
    if (opts && opts.expanded) return list.slice();
    if (list.length <= rows) return list.slice();
    return list.slice(0, rows);
}

function hiddenLeagueGameCount(games, opts) {
    var list = games || [];
    return Math.max(0, list.length - selectVisibleLeagueGames(list, opts).length);
}

/**
 * True when this event has a spread, a total, or a moneyline the board
 * will actually offer. An off-board moneyline does not count.
 */
function boardEventHasLine(slot, nowMs) {
    if (!slot) return false;
    if (slot.spreads || slot.totals) return true;
    var ml = slot.h2h || slot.moneyline;
    return !!(ml && moneylineMarketOnBoard(ml, nowMs));
}

/**
 * Sort rank for one game.
 *
 * While the event list is still loading, every game stays in kickoff order.
 * During a search, a game we have not fetched yet also stays in kickoff
 * order: the three rows already in memory would otherwise fill the cap and
 * the match the reader typed would sit under them, or draw as a dash.
 * A fetch that came back empty is a real miss and sinks.
 */
function boardGameRanksAsPriced(id, linesKnown, priced, resolved, holdUnresolved) {
    if (!linesKnown) return true;
    if (priced) return true;
    if (holdUnresolved && (!resolved || !resolved[id])) return true;
    return false;
}

function compareBoardGames(a, b, ctx) {
    ctx = ctx || {};
    var priced = ctx.priced || {};
    var resolved = ctx.resolved || {};
    var ar = boardGameRanksAsPriced(a && a.id, ctx.linesKnown, !!(a && priced[a.id]), resolved, !!ctx.holdUnresolved) ? 0 : 1;
    var br = boardGameRanksAsPriced(b && b.id, ctx.linesKnown, !!(b && priced[b.id]), resolved, !!ctx.holdUnresolved) ? 0 : 1;
    if (ar !== br) return ar - br;
    return String((a && a.start_time) || '').localeCompare(String((b && b.start_time) || ''));
}

/**
 * Event ids the board is about to draw.
 *
 * groups: [{ leagues: [{ key, games, outrights }] }]
 * expanded: { 'Basketball|NCAAB': true }
 */
function renderedBoardEventIds(groups, opts) {
    opts = opts || {};
    var rows = opts.rowsPerLeague || 3;
    var expanded = opts.expanded || {};
    var gameIds = [];
    var outrightIds = [];
    var seenG = Object.create(null);
    var seenO = Object.create(null);
    var sports = groups || [];
    for (var i = 0; i < sports.length; i++) {
        var leagues = (sports[i] && sports[i].leagues) || [];
        for (var j = 0; j < leagues.length; j++) {
            var lg = leagues[j] || {};
            var games = selectVisibleLeagueGames(lg.games, {
                rowsPerLeague: rows,
                expanded: !!(lg.key && expanded[lg.key]),
            });
            for (var g = 0; g < games.length; g++) {
                var id = games[g] && games[g].id;
                if (!id || seenG[id]) continue;
                seenG[id] = true;
                gameIds.push(id);
            }
            var outs = lg.outrights || [];
            for (var o = 0; o < outs.length; o++) {
                var oid = outs[o] && outs[o].id;
                if (!oid || seenO[oid]) continue;
                seenO[oid] = true;
                outrightIds.push(oid);
            }
        }
    }
    return { gameIds: gameIds, outrightIds: outrightIds };
}

/**
 * Ids that still need a request. Skip anything already stored, already
 * resolved (including a fetch that returned no row), or in flight.
 */
function boardMarketIdsToFetch(ids, state) {
    state = state || {};
    var loaded = state.loaded || {};
    var resolved = state.resolved || {};
    var inflight = state.inflight || {};
    var out = [];
    var seen = Object.create(null);
    var list = ids || [];
    for (var i = 0; i < list.length; i++) {
        var id = list[i];
        if (!id || seen[id]) continue;
        seen[id] = true;
        if (loaded[id] || resolved[id] || inflight[id]) continue;
        out.push(id);
    }
    return out;
}

/**
 * What one prefetch pass should do with the rows on screen.
 * markResolved: ids already in memory whose empty-or-present state is now
 * known, so the next pass can drop a real miss and reveal the next kickoff.
 */
function planBoardMarketFetch(rendered, state) {
    rendered = rendered || {};
    state = state || {};
    var loadedGames = state.loadedGames || {};
    var loadedOutrights = state.loadedOutrights || {};
    var resolved = state.resolved || {};
    var inflight = state.inflight || {};
    var needGames = boardMarketIdsToFetch(rendered.gameIds, {
        loaded: loadedGames,
        resolved: resolved,
        inflight: inflight,
    });
    var needOutrights = boardMarketIdsToFetch(rendered.outrightIds, {
        loaded: loadedOutrights,
        resolved: resolved,
        inflight: inflight,
    });
    var markResolved = [];
    var seen = Object.create(null);
    function consider(ids, loaded) {
        var list = ids || [];
        for (var i = 0; i < list.length; i++) {
            var id = list[i];
            if (!id || seen[id]) continue;
            if (loaded[id] && !resolved[id]) {
                seen[id] = true;
                markResolved.push(id);
            }
        }
    }
    consider(rendered.gameIds, loadedGames);
    consider(rendered.outrightIds, loadedOutrights);
    return {
        needGames: needGames,
        needOutrights: needOutrights,
        markResolved: markResolved,
    };
}

/** Append market rows by id. A second response for the same row is ignored. */
function mergeBoardMarketRows(current, incoming) {
    var base = current || [];
    var extra = incoming || [];
    if (!extra.length) return base;
    var seen = Object.create(null);
    for (var i = 0; i < base.length; i++) {
        if (base[i] && base[i].id) seen[base[i].id] = true;
    }
    var fresh = [];
    for (var j = 0; j < extra.length; j++) {
        var row = extra[j];
        if (!row || !row.id || seen[row.id]) continue;
        seen[row.id] = true;
        fresh.push(row);
    }
    if (!fresh.length) return base;
    return base.concat(fresh);
}

if (typeof module !== 'undefined' && module.exports) {
    module.exports = {
        pickFeaturedMarket: pickFeaturedMarket,
        preferBoardMarket: preferBoardMarket,
        featuredMainList: featuredMainList,
        isStaleBoardErrorMessage: isStaleBoardErrorMessage,
        isOffBoardSlipError: isOffBoardSlipError,
        slipLegsToMarkOffBoard: slipLegsToMarkOffBoard,
        submitFailureDisposition: submitFailureDisposition,
        OFF_BOARD_AMERICAN: OFF_BOARD_AMERICAN,
        MONEYLINE_MAX_AGE_MS: MONEYLINE_MAX_AGE_MS,
        OFF_BOARD_LABEL: OFF_BOARD_LABEL,
        moneylinePriceOffBoard: moneylinePriceOffBoard,
        moneylineMarketOnBoard: moneylineMarketOnBoard,
        foldMoneylineName: foldMoneylineName,
        moneylineNamesMatch: moneylineNamesMatch,
        boardMoneylineForTeam: boardMoneylineForTeam,
        orderedMoneylineSides: orderedMoneylineSides,
        leagueHeaderCount: leagueHeaderCount,
        BOARD_SEARCH_DEBOUNCE_MS: BOARD_SEARCH_DEBOUNCE_MS,
        BOARD_MARKET_FETCH_PASSES: BOARD_MARKET_FETCH_PASSES,
        showMoreStaysOnBoard: showMoreStaysOnBoard,
        selectVisibleLeagueGames: selectVisibleLeagueGames,
        hiddenLeagueGameCount: hiddenLeagueGameCount,
        boardEventHasLine: boardEventHasLine,
        boardGameRanksAsPriced: boardGameRanksAsPriced,
        compareBoardGames: compareBoardGames,
        renderedBoardEventIds: renderedBoardEventIds,
        boardMarketIdsToFetch: boardMarketIdsToFetch,
        planBoardMarketFetch: planBoardMarketFetch,
        mergeBoardMarketRows: mergeBoardMarketRows,
    };
}
