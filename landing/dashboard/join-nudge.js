// Suggested nudge copy. Link invites include the public invite URL, matching
// the Members "copy link" action. Addressed email invites are not pasted as
// a public code — that code only works for the address it was sent to.
// Nothing here sends mail or text.
(function (root) {
    var SENTENCE = 'You are invited to join our group on Booki. Use your invite to get started.';

    function message(invites) {
        var links = [];
        (invites || []).forEach(function (inv) {
            if (!inv || inv.email || !inv.invite_code) return;
            var url = 'https://bookisports.com/invite/' + inv.invite_code;
            if (links.indexOf(url) === -1) links.push(url);
        });
        if (!links.length) return SENTENCE;
        return SENTENCE + '\n\n' + links.join('\n');
    }

    root.BookiJoinNudge = { sentence: SENTENCE, message: message };
})(typeof window !== 'undefined' ? window : globalThis);
