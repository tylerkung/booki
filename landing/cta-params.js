// Forwards ?invite= from a marketing page onto dashboard and login links.
// Loaded after invite-handoff.js. No-ops when the page URL has no invite.
(function () {
    if (!window.BookiInvite || !window.BookiInvite.decorateDocument) return;
    window.BookiInvite.decorateDocument(document);
})();
