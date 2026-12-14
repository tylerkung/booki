/**
 * Knowledge base contents.
 *
 * Single source of truth for the left rail. Adding an article means adding a
 * line here — the rail renders itself on every page, so a new article never
 * requires editing the others. (Static site, so this is the cheapest way to
 * avoid the sidebar drifting page to page.)
 */
const KB_CONTENTS = [
    {
        group: 'Getting started',
        items: [
            { href: '/help/', title: 'Overview' },
            { href: '/help/how-to-run-your-group', title: 'How to run your group' },
        ],
    },
    {
        group: 'How odds work',
        items: [
            { href: '/help/how-odds-work', title: 'Where odds come from' },
        ],
    },
    {
        group: 'Running your group',
        items: [
            { href: '/help/settling-up', title: 'Settling up' },
        ],
    },
    {
        group: 'Limits and rules',
        items: [
            { href: '/help/credit-and-win-limits', title: 'Credit and win limits' },
            { href: '/help/how-picks-are-graded', title: 'How picks are graded' },
        ],
    },
    {
        group: 'Billing',
        items: [
            { href: '/help/free-vs-pro', title: 'Free and Pro' },
        ],
    },
];

(function renderKbRail() {
    const rail = document.getElementById('kb-rail');
    if (!rail) return;

    // Visitors land on clean paths (/help/ and /help/<article>). A direct
    // .html open still highlights the same item. /help/ matches Overview.
    function pageKey(value) {
        let path = String(value || '').split('?')[0].split('#')[0];
        if (path.endsWith('/')) path += 'index';
        path = path.replace(/\.html$/, '');
        const parts = path.split('/').filter(Boolean);
        return parts.pop() || 'index';
    }
    const current = pageKey(window.location.pathname);

    const markup = KB_CONTENTS.map((section) => {
        const links = section.items.map((item) => {
            const isCurrent = pageKey(item.href) === current;
            return `<li><a href="${item.href}"${isCurrent ? ' class="is-current" aria-current="page"' : ''}>${item.title}</a></li>`;
        }).join('');
        return `<div class="kb-group">
            <p class="kb-group-label">${section.group}</p>
            <ul class="kb-links">${links}</ul>
        </div>`;
    }).join('');

    rail.innerHTML = `<p class="kb-rail-title">Contents</p>${markup}`;

    // Mobile: the rail starts collapsed behind a toggle.
    const toggle = document.getElementById('kb-rail-toggle');
    if (toggle) {
        const collapse = () => {
            if (window.matchMedia('(max-width: 900px)').matches) rail.hidden = true;
        };
        collapse();
        window.addEventListener('resize', () => {
            if (!window.matchMedia('(max-width: 900px)').matches) rail.hidden = false;
        });
        toggle.addEventListener('click', () => { rail.hidden = !rail.hidden; });
    }
})();
