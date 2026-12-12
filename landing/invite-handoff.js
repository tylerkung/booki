// Invite code handoff shared by /invite/{code}, /dashboard/login.html, and
// the dashboard. The code has to outlive the URL: email confirmation, magic
// links, and the logged-out redirect from /dashboard/ all drop the query
// string. localStorage covers a new tab (the confirmation email); sessionStorage
// covers the same tab when localStorage is blocked. Cleared once the invite is
// claimed or rejected.
(function (global) {
    var KEY = 'booki_pending_invite';
    var NAME_KEY = 'booki_pending_invite_name';
    var BLOCK_KEY = 'booki_invite_blocked';
    // Survives a reload of the "check your email" screen. The password does
    // not: it lives in sessionStorage only, so this tab can sign in once the
    // link is clicked, and it dies when the tab closes.
    var AWAIT_KEY = 'booki_awaiting_verification';
    var SECRET_KEY = 'booki_verify_password';
    var AWAIT_TTL_MS = 24 * 60 * 60 * 1000;

    function normalize(raw) {
        return String(raw || '').toUpperCase().replace(/[^A-Z0-9]/g, '');
    }

    function stores() {
        var list = [];
        try { if (global.localStorage) list.push(global.localStorage); } catch (e) {}
        try { if (global.sessionStorage) list.push(global.sessionStorage); } catch (e) {}
        return list;
    }

    function getFrom(store, key) {
        try { return store.getItem(key) || ''; } catch (e) { return ''; }
    }

    function readCode() {
        var fromUrl = '';
        try {
            fromUrl = normalize(new URLSearchParams(global.location.search).get('invite'));
        } catch (e) {}
        if (fromUrl) return fromUrl;
        var found = '';
        stores().some(function (store) {
            found = normalize(getFrom(store, KEY));
            return !!found;
        });
        return found;
    }

    function writeCode(code, name) {
        stores().forEach(function (store) {
            try {
                store.setItem(KEY, code);
                if (name) store.setItem(NAME_KEY, name);
            } catch (e) {}
        });
    }

    function clearCode() {
        stores().forEach(function (store) {
            try {
                store.removeItem(KEY);
                store.removeItem(NAME_KEY);
            } catch (e) {}
        });
    }

    // Only drop storage when it holds THIS code. An invalid link must not wipe
    // a different invite the browser was already holding.
    function clearCodeIf(code) {
        stores().forEach(function (store) {
            try {
                if (getFrom(store, KEY) === code) {
                    store.removeItem(KEY);
                    store.removeItem(NAME_KEY);
                }
            } catch (e) {}
        });
    }

    function readName() {
        var name = '';
        stores().some(function (store) {
            name = getFrom(store, NAME_KEY);
            return !!name;
        });
        return name;
    }

    function writeBlocked(title, detail) {
        var payload = JSON.stringify({ title: title, detail: detail });
        stores().forEach(function (store) {
            try { store.setItem(BLOCK_KEY, payload); } catch (e) {}
        });
    }

    function readBlocked() {
        var raw = '';
        stores().some(function (store) {
            raw = getFrom(store, BLOCK_KEY);
            return !!raw;
        });
        if (!raw) return null;
        try {
            var parsed = JSON.parse(raw);
            if (parsed && parsed.detail) return parsed;
        } catch (e) {}
        return { title: "This invite isn't valid", detail: raw };
    }

    function clearBlocked() {
        stores().forEach(function (store) {
            try { store.removeItem(BLOCK_KEY); } catch (e) {}
        });
    }

    function writeAwaiting(email) {
        var payload = JSON.stringify({ email: String(email || '').trim(), at: Date.now() });
        stores().forEach(function (store) {
            try { store.setItem(AWAIT_KEY, payload); } catch (e) {}
        });
    }

    function readAwaiting() {
        var raw = '';
        stores().some(function (store) {
            raw = getFrom(store, AWAIT_KEY);
            return !!raw;
        });
        if (!raw) return null;
        try {
            var parsed = JSON.parse(raw);
            if (!parsed || !parsed.email) return null;
            if (parsed.at && Date.now() - parsed.at > AWAIT_TTL_MS) return null;
            return { email: String(parsed.email), at: parsed.at || 0 };
        } catch (e) {
            return null;
        }
    }

    function clearAwaiting() {
        stores().forEach(function (store) {
            try { store.removeItem(AWAIT_KEY); } catch (e) {}
        });
        clearVerifySecret();
    }

    function sessionStore() {
        try { return global.sessionStorage || null; } catch (e) { return null; }
    }

    function writeVerifySecret(password) {
        var store = sessionStore();
        if (!store || !password) return;
        try { store.setItem(SECRET_KEY, password); } catch (e) {}
    }

    function readVerifySecret() {
        var store = sessionStore();
        if (!store) return '';
        return getFrom(store, SECRET_KEY);
    }

    function clearVerifySecret() {
        var store = sessionStore();
        if (!store) return;
        try { store.removeItem(SECRET_KEY); } catch (e) {}
    }

    // Origin passed as emailRedirectTo. The confirm-signup template appends
    // /verify?token={{ .TokenHash }}&type=signup, so this must be the origin
    // with no path and no trailing slash. A preview origin only works once it
    // is on the Auth redirect allow list; until then sign-up retries without it.
    function emailConfirmOrigin(origin) {
        var base = String(origin || '').trim().replace(/\/+$/, '');
        if (!/^https?:\/\//i.test(base)) return '';
        return base;
    }

    // Where /verify sends someone who just confirmed. Absolute, because that
    // page is at the site root. No invite means the ordinary dashboard, which
    // is still the organizer path.
    function dashboardTarget(code) {
        var normalized = normalize(code);
        if (!normalized) return '/dashboard/';
        return '/dashboard/?invite=' + encodeURIComponent(normalized);
    }

    function alreadyInGroupCopy(name) {
        var who = String(name || '').trim();
        if (!who) return 'You\u2019re already in this group';
        return 'You\u2019re already in ' + who + '\u2019s group';
    }

    // signup | login | ''. Anything else is ignored so a stray ?mode=
    // cannot flip the form.
    function readMode(search) {
        var raw = '';
        try {
            var source = typeof search === 'string' ? search : global.location.search;
            raw = new URLSearchParams(source).get('mode') || '';
        } catch (e) {}
        if (raw === 'signup' || raw === 'login') return raw;
        return '';
    }

    // Logged-out destination. /dashboard/ stays HTTP 200; this is the query
    // the page forwards to login.html. An invite wins the query string so
    // the join flow still opens. mode=signup opens Create Account; mode=login
    // and a missing mode leave the Log In form.
    function loginLocation(opts) {
        opts = opts || {};
        var params = new URLSearchParams();
        var code = normalize(opts.invite);
        if (code) params.set('invite', code);
        var mode = '';
        if (opts.mode === 'signup' || opts.mode === 'login') mode = opts.mode;
        else if (!('mode' in opts)) mode = readMode(opts.search);
        if (mode) params.set('mode', mode);
        var base = opts.base || 'login.html';
        var q = params.toString();
        return q ? (base + '?' + q) : base;
    }

    // A refused invite used to stick in localStorage and reopen on every later
    // visit, including a bare login and an explicit signup or login click.
    // A code still in the URL is a real join attempt and is left alone.
    // An explicit mode with no code in the URL is organizer auth: drop both
    // the refusal and any stored code. A bare visit drops only the refusal,
    // so a live handoff code (email confirm, /dashboard/ redirect) survives.
    function inviteLockRelease(input) {
        input = input || {};
        var urlInvite = normalize(input.urlInvite);
        var mode = input.mode === 'signup' || input.mode === 'login' ? input.mode : '';
        if (urlInvite) return { clearBlocked: false, clearCode: false };
        if (mode) return { clearBlocked: true, clearCode: true };
        if (input.blocked) return { clearBlocked: true, clearCode: false };
        return { clearBlocked: false, clearCode: false };
    }

    // Where to send a logged-out /dashboard/ visit. Applies the lock release
    // so the caller can clear storage before navigating.
    function loggedOutTarget(search, stored) {
        stored = stored || {};
        var params = new URLSearchParams(search || '');
        var urlInvite = normalize(params.get('invite'));
        var modeRaw = params.get('mode') || '';
        var mode = modeRaw === 'signup' || modeRaw === 'login' ? modeRaw : '';
        var release = inviteLockRelease({
            urlInvite: urlInvite,
            mode: mode,
            blocked: !!stored.blocked,
        });
        var invite = urlInvite;
        if (!urlInvite && !release.clearCode) invite = normalize(stored.code);
        return {
            // Absolute, so a pretty URL of /dashboard or /dashboard/ both land on
            // /dashboard/login.html with the invite still in the query string.
            href: loginLocation({ invite: invite, mode: mode, base: '/dashboard/login.html' }),
            clearBlocked: release.clearBlocked,
            clearCode: release.clearCode,
        };
    }

    function isAuthHref(href) {
        // Pretty URLs rewrite login.html to /dashboard/login. Match that form,
        // the .html form, and the dashboard root, including relative hrefs.
        return /(?:^|[./])dashboard\/(?:login(?:\.html)?)?(?:[?#]|$)/.test(String(href || ''));
    }

    // Keep an invite code on dashboard and login links. Log In links gain
    // mode=login so they still open the Log In form for that join.
    function withInvite(href, code) {
        var normalized = normalize(code);
        if (!normalized || !href || !isAuthHref(href)) return href;
        var hash = '';
        var base = String(href);
        var hi = base.indexOf('#');
        if (hi >= 0) {
            hash = base.slice(hi);
            base = base.slice(0, hi);
        }
        var q = '';
        var qi = base.indexOf('?');
        if (qi >= 0) {
            q = base.slice(qi + 1);
            base = base.slice(0, qi);
        }
        var params = new URLSearchParams(q);
        if (!params.get('invite')) params.set('invite', normalized);
        if (/\/login(?:\.html)?$/.test(base) && !params.get('mode')) params.set('mode', 'login');
        var qs = params.toString();
        return base + (qs ? '?' + qs : '') + hash;
    }

    function decorateDocument(doc) {
        var code = '';
        try {
            code = normalize(new URLSearchParams(global.location.search).get('invite'));
        } catch (e) {}
        if (!code) return;
        writeCode(code, readName());
        var root = doc || global.document;
        if (!root || !root.querySelectorAll) return;
        var anchors = root.querySelectorAll('a[href]');
        for (var i = 0; i < anchors.length; i++) {
            var href = anchors[i].getAttribute('href');
            if (!isAuthHref(href)) continue;
            anchors[i].setAttribute('href', withInvite(href, code));
        }
    }

    function ensureInUrl(code) {
        try {
            var url = new URL(global.location.href);
            if (url.searchParams.get('invite') === code) return;
            url.searchParams.set('invite', code);
            global.history.replaceState({}, '', url.toString());
        } catch (e) {}
    }

    function stripFromUrl() {
        try {
            var url = new URL(global.location.href);
            if (!url.searchParams.has('invite') && !url.searchParams.has('mode')) return;
            url.searchParams.delete('invite');
            url.searchParams.delete('mode');
            global.history.replaceState({}, '', url.toString());
        } catch (e) {}
    }

    global.BookiInvite = {
        normalize: normalize,
        readCode: readCode,
        writeCode: writeCode,
        clearCode: clearCode,
        clearCodeIf: clearCodeIf,
        readName: readName,
        writeBlocked: writeBlocked,
        readBlocked: readBlocked,
        clearBlocked: clearBlocked,
        readMode: readMode,
        loginLocation: loginLocation,
        inviteLockRelease: inviteLockRelease,
        loggedOutTarget: loggedOutTarget,
        isAuthHref: isAuthHref,
        withInvite: withInvite,
        decorateDocument: decorateDocument,
        ensureInUrl: ensureInUrl,
        stripFromUrl: stripFromUrl,
        writeAwaiting: writeAwaiting,
        readAwaiting: readAwaiting,
        clearAwaiting: clearAwaiting,
        writeVerifySecret: writeVerifySecret,
        readVerifySecret: readVerifySecret,
        clearVerifySecret: clearVerifySecret,
        emailConfirmOrigin: emailConfirmOrigin,
        dashboardTarget: dashboardTarget,
        alreadyInGroupCopy: alreadyInGroupCopy,
    };
})(window);
