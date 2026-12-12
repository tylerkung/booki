// Splits an organizer's unclaimed invites into the active pending list and
// a secondary expired list. Already-joined members (same email, account
// linked, not archived) are in neither — they belong on the members list.
// Link invites expire. Email invites do not, for the addressed person.
(function (root) {
    function normEmail(value) {
        return String(value || '').trim().toLowerCase();
    }

    function isJoinedMember(player) {
        if (!player || !player.auth_user_id) return false;
        return player.status !== 'archived';
    }

    function isExpiredLink(inv, now) {
        if (!inv || inv.email || inv.claimed_at || !inv.expires_at) return false;
        var when = now instanceof Date ? now : new Date(now || Date.now());
        var expires = new Date(inv.expires_at).getTime();
        return !isNaN(expires) && expires < when.getTime();
    }

    function partitionInvites(invites, players, now) {
        var when = now instanceof Date ? now : new Date(now || Date.now());
        var joinedEmails = {};
        (players || []).forEach(function (player) {
            if (!isJoinedMember(player)) return;
            var email = normEmail(player.email);
            if (email) joinedEmails[email] = true;
        });
        var active = [];
        var expired = [];
        (invites || []).forEach(function (inv) {
            if (!inv || inv.claimed_at) return;
            var email = normEmail(inv.email);
            if (email && joinedEmails[email]) return;
            if (isExpiredLink(inv, when)) expired.push(inv);
            else active.push(inv);
        });
        return { active: active, expired: expired };
    }

    var api = {
        normEmail: normEmail,
        isJoinedMember: isJoinedMember,
        isExpiredLink: isExpiredLink,
        partitionInvites: partitionInvites,
    };
    root.BookiPendingInvites = api;
})(typeof window !== 'undefined' ? window : globalThis);
