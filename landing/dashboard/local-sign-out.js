// Ends this browser's session, then opens the login page.
//
// signOut({ scope: 'local' }) posts to /auth/v1/logout?scope=local and only
// then drops the stored session. onAuthStateChange fires SIGNED_OUT as soon
// as that stored session is gone. A redirect from that handler aborts the
// logout request, so the server never revokes this refresh token.
//
// Callers set signingOut first and skip their own redirect. This function
// waits for signOut, or for a short timeout, and only then navigates.
(function (root) {
    var DEFAULT_TIMEOUT_MS = 3000;

    function clearAuthStorage(storage) {
        if (!storage || typeof storage.key !== 'function' || typeof storage.removeItem !== 'function') return;
        var keys = [];
        var count = storage.length || 0;
        for (var i = 0; i < count; i++) {
            var key = storage.key(i);
            if (key && key.indexOf('sb-') === 0 && key.indexOf('auth-token') !== -1) keys.push(key);
        }
        for (var j = 0; j < keys.length; j++) storage.removeItem(keys[j]);
    }

    // True when a missing session should send the browser to login.
    // An explicit logout owns the redirect, so this stays false while it runs.
    function authChangeRedirects(session, signingOut) {
        if (signingOut) return false;
        return !session;
    }

    function signOutThenRedirect(opts) {
        var timeoutMs = opts.timeoutMs == null ? DEFAULT_TIMEOUT_MS : opts.timeoutMs;
        var finished = false;
        var timer;
        var signOut = Promise.resolve().then(function () {
            return opts.auth.signOut({ scope: 'local' });
        }).then(function () {
            finished = true;
        }, function () {
            finished = false;
        });
        var timeout = new Promise(function (resolve) {
            timer = setTimeout(resolve, timeoutMs);
        });
        return Promise.race([signOut, timeout]).then(function () {
            if (timer) clearTimeout(timer);
            if (!finished) clearAuthStorage(opts.storage);
            opts.location.href = 'login.html';
        });
    }

    root.BookiLocalSignOut = {
        DEFAULT_TIMEOUT_MS: DEFAULT_TIMEOUT_MS,
        clearAuthStorage: clearAuthStorage,
        authChangeRedirects: authChangeRedirects,
        signOutThenRedirect: signOutThenRedirect,
    };
})(typeof window !== 'undefined' ? window : globalThis);
