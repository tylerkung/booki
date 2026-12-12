// First-week checklist state. Group is the organizer record. Invite is done
// once a member has joined, and pending while an active invite is still open.
// The first pick unlocks as soon as the group exists, including while invites
// are still pending.
(function (root) {
    function checklistState(input) {
        input = input || {};
        var hasGroup = !!input.hasGroup;
        var hasPick = !!input.hasPick;
        var parts = { active: [] };
        if (root.BookiPendingInvites) {
            parts = root.BookiPendingInvites.partitionInvites(input.invites, input.players, input.now || new Date());
        }
        var joined = (input.players || []).filter(function (player) {
            if (root.BookiPendingInvites) return root.BookiPendingInvites.isJoinedMember(player);
            return !!(player && player.auth_user_id && player.status !== 'archived');
        });
        var inviteDone = joined.length > 0;
        var invitePending = !inviteDone && parts.active.length > 0;
        var steps = {
            group: hasGroup ? 'done' : 'todo',
            invite: !hasGroup ? 'locked' : (inviteDone ? 'done' : (invitePending ? 'pending' : 'todo')),
            pick: !hasGroup ? 'locked' : (hasPick ? 'done' : 'todo'),
        };
        var completeCount = [steps.group, steps.invite, steps.pick].filter(function (step) {
            return step === 'done';
        }).length;
        var primary = null;
        if (!hasGroup) primary = 'group';
        else if (steps.invite === 'pending' && steps.pick !== 'done') primary = 'pick';
        else if (steps.invite === 'todo') primary = 'invite';
        else if (steps.pick !== 'done') primary = 'pick';
        var allComplete = completeCount === 3;
        // The "still open" line is only true while Invite friends is the open
        // step. A joined member finishes that step even if other invites are
        // still out, and a finished checklist must not say the week is in progress.
        var subtitle = 'Three steps to set up your group this week.';
        if (allComplete) subtitle = 'Your group is ready for the week.';
        else if (steps.invite === 'pending') {
            subtitle = 'Your first week is in progress. The Invite friends step is still open.';
        }
        return {
            completeCount: completeCount,
            steps: steps,
            primary: primary,
            allComplete: allComplete,
            joinedCount: joined.length,
            pendingCount: parts.active.length,
            activeInvites: parts.active,
            subtitle: subtitle,
        };
    }

    root.BookiFirstWeek = { checklistState: checklistState };
})(typeof window !== 'undefined' ? window : globalThis);
