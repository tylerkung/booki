# Booki - iOS Sports Betting Management App

## What is Booki?

Booki is an iOS app for managing a small-scale sports betting operation. It has two types of users:

1. **Bookies** - The operators who manage players, accept bets, track balances, and settle accounts
2. **Players** - People who place bets with the bookie and track their own activity

Think of it like a personal bookkeeping app for friendly sports betting among a group of friends or a small community.

---

## App Overview

### For Bookies (Main Users)
- **Dashboard**: See today's action, total exposure, pending bets, and alerts
- **Games**: Browse upcoming sporting events and their betting lines (spreads, moneylines, totals)
- **Bets**: View all bets across all players, filter by status
- **Players**: Manage player accounts, credit limits, balances, and collection status
- **Grading**: Grade completed events and settle bets
- **Settings**: Configure acceptance rules, export data, manage account

### For Players
- **View Balance**: See what they owe or are owed
- **View Bets**: See their active and settled bets
- **View Activity**: See their transaction history (deposits, withdrawals, settlements)

---

## How the App is Organized

The app follows a clear folder structure:

```
Booki/
├── BookiApp.swift          # App entry point - sets up the app
├── ContentView.swift       # Main navigation (tab bar for bookies)
├── Models/                 # Data structures (what the app stores)
├── Views/                  # User interface screens
├── ViewModels/             # Logic for views (currently minimal)
├── Services/               # Business logic and utilities
└── Info.plist              # App configuration
```

### Models (The Data)

These define what information the app stores:

| Model | What it Stores |
|-------|---------------|
| **Bookie** | The operator's profile (name, email, subscription status) |
| **Player** | A bettor's info (name, credit limit, balance, invite code, status) |
| **Event** | A sporting event (teams, sport, start time, status) |
| **Market** | A betting line on an event (spread, moneyline, or total) |
| **Bet** | A wager placed by a player (stake, odds, selection, status) |
| **LedgerEntry** | A financial transaction (settlements, adjustments, payments) |
| **AcceptancePolicy** | Rules for auto-accepting bets |
| **SettlementPeriod** | A weekly settlement window |
| **PlayerSettlement** | A player's settlement within a period |
| **UserAgreement** | Record of a user accepting Terms of Service |
| **AuditEvent** | A logged action for audit trail (bet changes, settlements) |

### Views (The Screens)

These are what users see and interact with:

| View | Purpose |
|------|---------|
| **AuthGateView** | Login/signup screen - routes users to bookie or player view |
| **DashboardView** | Bookie's home screen with key metrics |
| **GamesView** | Browse events and place bets |
| **BetsListView** | All bets with filtering |
| **PlayersListView** | Player management |
| **PlayerDetailView** | Individual player details and actions |
| **GradingView** | Grade events and settle bets |
| **SettingsView** | App settings and account |
| **PlayerMainView** | Player's read-only view of their account |
| **PlayerClaimView** | Where players claim their account with invite code |
| **UserAgreementView** | Terms of Service acceptance screen |
| **BetHistoryView** | Timeline of all changes to a bet (audit trail) |

### Services (The Logic)

These handle the business rules and calculations:

| Service | What it Does |
|---------|-------------|
| **BalanceService** | Calculates player balances from ledger entries |
| **LiabilityService** | Calculates potential payouts on bets |
| **ExposureService** | Calculates bookie's risk exposure |
| **BetService** | Creates and manages bets |
| **GradingService** | Grades and settles single bets |
| **ParlayGradingService** | Calculates parlay outcomes with push/void policy support |
| **PlayerService** | Manages player accounts |
| **AuthManager** | Handles login/logout and user sessions |
| **SyncService** | Syncs data between device and cloud |
| **RealtimeService** | Receives live updates from other devices |
| **InviteCodeService** | Generates and validates player invite codes |
| **OddsAPIService** | Fetches sports, odds, and scores from The Odds API |
| **OddsAPIMapper** | Converts API responses to app models |
| **AgreementService** | Checks and submits Terms of Service acceptance |
| **EdgeFunctionService** | Calls Supabase Edge Functions with auth and retry logic |
| **AuditService** | Fetches audit history for bets and entities |
| **BetSlipManager** | Manages bet slip state (selections, stake, parlay mode) |

---

## Key Concepts Explained

### How Balances Work

The app uses a **ledger system** - every financial change is recorded as a transaction:
- When a bet settles, a ledger entry is created
- When a bookie adjusts a balance, a ledger entry is created
- When a payment is logged, a ledger entry is created

The player's balance is calculated by adding up all their ledger entries. This creates an audit trail where you can always see how a balance was reached.

**Balance Convention:**
- Positive balance = player owes the bookie money
- Negative balance = bookie owes the player money (player is winning)

### How Bets Flow

**Auto-Pilot Mode (Default):**
1. **Accepted** - Bet is submitted and auto-accepted immediately
2. **Graded** - When game finalizes, bet is auto-graded as win/loss/push
3. **Settled** - Bookie settles the bet (payout/loss recorded in ledger)

**Manual Mode (Opt-in):**
1. **Pending** - Bet is submitted, waiting for bookie to review
2. **Accepted/Declined** - Bookie approves or rejects the bet
3. **Ready to Grade** - Event is over, bet needs manual grading
4. **Graded** - Bookie marks bet as win/loss/push
5. **Settled** - Payout/loss recorded in ledger

### How Authentication Works

The app uses **Supabase** for user accounts:
- Bookies sign up with email/password or Apple Sign-In
- Players are invited by bookies via an **invite code**
- When a player enters their code, they create their own login
- The app knows if you're a bookie or player and shows the right interface

### How Data Syncs

The app is **local-first** with cloud sync:
1. All data is stored locally on the device (works offline)
2. Changes sync to Supabase cloud when online
3. Other devices receive updates in real-time
4. If there's a conflict, the first write wins

**Row Level Security (RLS)** ensures:
- Each bookie only sees their own data
- Players only see their own bets and balances
- No one can access another bookie's players

---

## What's Been Implemented

### Phase 1: Core Betting Platform
- Event and market management
- Bet placement and tracking
- Player management with credit limits
- Balance calculations and ledger system
- Liability and exposure calculations
- Bet grading (win/loss/push)
- Parlay betting support
- Dark sports-betting theme

### Phase 2: Player Experience
- Player-facing views
- Bet history grouped by ticket
- Collection status tracking (reminded, promised, overdue)
- Weekly settlement workflow

### Phase 3: Authentication & Multi-Tenancy
- Supabase authentication (email/password + Apple Sign-In)
- Bookie signup and login
- Multi-tenant database with Row Level Security
- Each bookie's data is completely isolated

### Phase 4: Sync & Real-time
- Bidirectional sync between device and cloud
- Real-time updates across devices
- Offline support with sync-when-online
- Conflict detection and resolution
- Network status monitoring

### Phase 5: Player Invites & Accounts
- Bookie logout functionality
- Invite code generation for players
- Player account claiming flow
- Player login and authentication
- Read-only player view (PlayerMainView)
- Role-based routing (bookie vs player)

### Phase 6: Odds API Integration
- The Odds API service for fetching sports data
- Import events from API by sport (NBA, NFL, MLB, etc.)
- Fetch scores for completed games
- Auto-update events with final scores
- Refresh odds for upcoming events (line movements)
- API quota tracking and persistence
- Settings UI for API key and bookmaker preference
- Manual import triggers (quota-conscious design)

### Phase 7: Server Authority & Legal Acknowledgment
- **Terms of Service Flow**
  - Required legal acknowledgment before using the app
  - Version tracking for ToS updates (force re-acceptance when terms change)
  - Immutable audit trail of all acceptances
  - Integrated into both bookie signup and player claim flows

- **Server-Authoritative Edge Functions**
  - All critical betting operations run server-side (not client)
  - `submit_bet` - Player bet submission with event lock validation
  - `accept_bet` - Bookie bet acceptance with ownership validation
  - `grade_bet` - Bookie grading with status validation
  - `settle_bet` - Atomic settlement with ledger entry creation
  - `adjust_balance` - Manual balance adjustments with required reason
  - `reverse_settlement` - Undo settlements for mistake correction
  - `override_grade` - Change grades with auto-reversal if settled

- **Idempotency & Retry Safety**
  - All Edge Functions use idempotency keys to prevent duplicates
  - iOS app retries network failures with exponential backoff (1s, 2s, 4s)
  - Same idempotency key returns cached response on retry

- **Audit Trail & Dispute Resolution**
  - Every bet action logged with actor, timestamp, before/after state
  - BetHistoryView shows complete timeline of bet changes
  - Bookies can override grades with required reason
  - Bookies can reverse settlements with required reason
  - All corrections create audit records for accountability

### Phase 8: Auto-Pilot Mode & Shared Events
- **Auto-Accept Bets**
  - Bets are accepted immediately by default (no manual approval needed)
  - Bookies can opt-in to manual approval via Settings toggle
  - Audit events logged for auto-accepted bets

- **Auto-Grade Bets**
  - When games finalize, bets are automatically graded
  - Supports moneyline (winner), spread (point differential), and totals (over/under)
  - Bookies can opt-in to manual grading via Settings toggle
  - Grade results stored and displayed (e.g., "Final: 110-105")

- **Shared Events Architecture**
  - Events/games are shared across all bookies (no bookie_id)
  - All bookies see the same games and scores from Odds API
  - Players and bets remain bookie-specific
  - Simplifies multi-bookie deployments

- **Settings UI for Manual Modes**
  - "Require manual bet approval" toggle
  - "Grade bets manually" toggle
  - Both default to OFF (auto-pilot mode)

### Phase 9: Games Filtering & Data Management
- **Smart Games View Filtering**
  - Bookie sees "Upcoming" (default) or "Past" events via toggle
  - Upcoming: Active events + recently finished (last 48 hours)
  - Past: Completed events older than 48 hours
  - Events sorted appropriately (upcoming by soonest, past by most recent)

- **Player Game Filtering**
  - Players only see events they can actually bet on
  - Hides past events, locked events, and canceled events
  - Clean betting experience focused on available games

- **Historical Data Preservation**
  - All events kept in database permanently
  - Bet history maintains full event context (teams, scores)
  - No data loss - filtering is UI-only

- **UUID Case Sensitivity Fix**
  - Fixed event lookups across 9 view files
  - Case-insensitive comparison for iOS/PostgreSQL compatibility

### Phase 10: Acceptance Policy Enforcement
- **Server-Side Policy Evaluation**
  - `submit_bet` and `submit_parlay` Edge Functions enforce acceptance policies
  - Stake threshold validation (auto-accept limit, require-approval threshold)
  - New player review (bets from players below bet count threshold require approval)
  - Policy violations stored in `policy_violation_reason` column

- **Parlay-Specific Rules**
  - `auto_accept_parlays` setting to require manual approval for parlays
  - `parlay_max_legs` limit enforcement
  - Parlay legs inherit stake and new-player checks from single bets

- **Policy Violation Display**
  - Bookie sees why a bet requires review (e.g., "Stake exceeds limit", "New player")
  - Violations shown in BetsListView for pending bets
  - Multiple violations combined with comma separator

- **Parlay Grading & Settlement**
  - `ParlayGradingService` calculates combined parlay outcomes
  - Push/void policy support: "Treat as Push" or "Reduce Legs & Reprice"
  - Single ledger entry for entire parlay (not per-leg)
  - Projected payout display during grading

### Phase 11: Grading Improvements
- **Server-Finalized Event Support**
  - GradingView now shows `accepted` bets whose events are `final`
  - Fixes issue where server-side finalization (via auto_refresh_games) didn't surface bets for grading
  - Bets transition to grading list automatically when events sync as final

### Phase 12: Betting Experience Overhaul
- **Parlay Submission Endpoint**
  - New `submit_parlay` Edge Function for atomic parlay submission
  - Single network call creates all legs with shared ticket_id
  - Locked event validation rejects entire parlay if any leg is locked
  - Swift types (ParlayLeg, SubmitParlayRequest/Response) in BetService

- **Enhanced Bet Slip**
  - Parlay mode uses dedicated endpoint instead of per-leg singles calls
  - Per-item stakes auto-initialized when mode switches from parlay to singles
  - Mode switch explanation banner shown to player
  - Same-game parlay advisory warning (non-blocking)
  - Parlay-specific loading state ("Submitting parlay..." vs "Submitting 1 of N...")
  - Locked event error display with highlighting and removal button
  - All inputs disabled during submission

- **Bet Model Enrichment**
  - Added `eventDescription`, `sportLeague`, `sideIndicator`, `marketId` fields to Bet
  - Offline fallback: bet rows show stored event context when event not cached
  - Sport league abbreviation (e.g., "NBA") shown in bet list rows
  - Consistent `MarketType.displayName` for title-case market labels

### Phase 16: Alternate Lines
- **Alternate Spreads & Totals**
  - Fetches alternate_spreads and alternate_totals from The Odds API (same endpoint, no extra API cost)
  - Groups outcomes by point value into paired markets (home/away for spreads, over/under for totals)
  - New MarketType cases: `alternateSpread`, `alternateTotal`, `teamTotal`
  - Composite market upsert key supports multiple markets per type per event
  - Grading reuses existing spread/total logic for alternate lines

- **GameDetailView Alternate Lines Tab**
  - "Alternate Lines" tab now populated with alt spreads and alt totals
  - Markets sorted by line value for easy browsing
  - "All Markets" tab filtered to main lines only (no alternate clutter)
  - Alternate markets selectable and addable to bet slip

### Phase 17: Default UX & Organizer Upsell
- **Standalone user experience**: New users land in PlayerMainView (no bookie record created)
- **Synthetic player**: $10,000 default credit, 25 open bet limit for standalone users
- **"Be an Organizer" upsell**: `BecomeOrganizerView` with feature highlights and CTA
- **Step down**: Organizers can revert to standalone via Settings (if no active members/invites)
- **Pro upgrade blocked**: ProUpgradeSheet shows "Coming Soon" instead of checkout flow
- **Account deletion**: `delete_bookie_data` RPC for atomic cleanup with immutability trigger handling

### Phase 18: API Optimization & Live Scores
- **Hourly auto-refresh**: Cron runs every hour (was every 2 hours), 50 game cap
- **Smart live scores**: `refresh_live_scores` edge function runs every 5 min
- **Sport duration estimates**: Only fetches scores when games are near ending (finishing window)
- **Odds API upgrade**: 20,000 calls/month paid tier

### Phase 19: Win Limit & Web Dashboard
- **Win limit feature**: Per-member `win_limit` + `win_limit_action` (block/require_approval) on players table, bookie defaults on bookies table
- **Server enforcement**: `submit_bets` and `submit_parlay` check net winnings against win limit — block returns 403, require_approval creates pending bets
- **iOS UI**: Editable win limit on member detail, default win limit in Member Settings, bet slip warning/block banners
- **Web dashboard**: 3-column member detail grid (Balance/Credit Limit/Win Limit), inline editing, styled tooltips, bet slip validation
- **Web sign-out**: Log Out, account deletion, and organizer step-down end only this browser's session. The browser goes to `login.html` after `signOut({ scope: 'local' })` settles, or after 3 seconds if that call does not finish.
- **Web bet slip sidebar**: Desktop persistent sidebar with bidirectional staking (Stake/Potential fields), mobile keeps floating bar + modal
- **Web-first repositioning**: Landing pages updated from iOS-first to web-first messaging, become an organizer flow
- **Settlement fix**: Fixed `settlementMarkPaid()` error handling, removed last-row table border

### Phase 20: Platform Admin Dashboard
- **Read-only admin browser**: `landing/admin/` served at `/admin/` — overview, users, organizers, members, pending invites, outstanding picks, graded picks, balances, plus organizer/member/pick detail pages, global search, data-quality checks and a SQL runner
- **Graded picks**: one row per ticket (a parlay opens its legs in the row), with grade time, group, member, sport, event, stake, result, the ledger amount, and the settlement row. Flags mark a payout that does not match the ledger, a parlay with missing legs or leg results, and more than one active settlement. A count links to picks still open on a final game. Fixed `admin_query` views only — deploy that function by hand; no migration
- **Global search**: one box matching names, emails and teams, and resolving a pasted UUID against member, organizer, bet, ticket and invite ids
- **Data quality**: duplicate events, picks with a missing event, markets on finished games, games past start still scheduled, stranded accounts, ledger hash-chain validity
- **SQL runner**: SELECT-only, enforced twice and never by keyword matching — a `FROM` subquery wrapper (blocks DML, DDL, data-modifying CTEs) plus a `BEGIN READ ONLY` connection (blocks writes reached via a function call). Row cap, statement timeout, CSV export
- **Server-side gate**: `admin_query` edge function resolves the caller's email from their JWT and checks the `ADMIN_EMAILS` secret; non-admins receive 404 (not 403) so the endpoint's existence is not disclosed
- **Entity resolution**: every foreign key renders as a name with its identifying detail, with the full UUID one click from the clipboard
- **Read-only by design**: writes would bypass the idempotency, audit trail and ledger hash chain the edge functions enforce, so every query is a `SELECT`
- **Test-account filter**: synthetic and load-test accounts hidden by default and applied consistently across the overview and its tables
- **Wave texture**: iOS `WaveBackground` ported to web pick cards and pick detail pages via `--wave-texture` / `--wave-opacity` tokens
- **Bet slip fixes**: toasts were never visible (`toast.visible` was never set), parlays were rejected for every organizer because `bookies.manual_bet_acceptance` did not exist (migration 037)

### Phase 21: QA Fixes, Attribution & Player Props

**QA pass (August 2026)** — 12 items reported, 7 fixed, 1 closed as working-as-designed, 5 did not reproduce
- **Invite landing page rebuilt**: `/invite/{code}` had *no server lookup* — it validated only the SHAPE of the last path segment, so `/invite` rendered the literal word **INVITE** as a copyable code. Migration 052 adds `get_invite(p_code)`: SECURITY DEFINER, throttled per forwarded IP, returning a display projection that never includes `bookie_id` or the invitee email
- **Invite codes now reach signup**: GET STARTED was a bare `/dashboard/` link, so bearer invites were never redeemable. The code is carried to `login.html?invite=CODE` and persisted (`localStorage`, `sessionStorage`, and `user_metadata.pending_invite`) because email verification loses the query string
- **Invite join is a player, not an organizer** (Nov 16, 2026): a valid code opens "Join {organizer}'s group", `claim_invite` runs after login or sign-up, and the member lands on Games. Invalid, expired, and already-used codes ask for a new link and do not create a `bookies` row. "Want to run your own group instead?" is the only path from that screen to organizer sign-up. Organizer sign-up with no invite is unchanged
- **Invite name and email confirm** (Nov 16, 2026): the name typed on Join Group is saved on the new member. The check-your-email screen survives a reload and continues into Games once the link is confirmed, including from `/verify` when a pending invite is on the account. An existing member who opens another invite is told they're already in the group; that invite is left unused
- **Events tab**: rendered the "no events" empty state before querying, because `isLoadingEvents` defaulted to `false`. Five flags corrected; `scripts/check-loading-guards.py` added to the suite
- **Signup UX**: client-side email validation (the page has no `<form>`, so `type="email"` never validated), human error copy mapped from Supabase's, and Resend / Use-a-different-email on the verification screen
- **Win rate** divided losses by the total; **invite TTL copy** said 24 hours against a 7-day server value
- **Invite expiry copy, again (November 2026)**: the email `create_invite` sends and the dashboard's link confirmation had kept the old wording (email: "expires in 24 hours" and "open the app"; confirmation: a raw hour count such as "167 hours"). Addressed invites now say they don't expire; link invites say 7 days, with days and hours plus a date when the window isn't a whole number of days. The CTA is the web invite URL. Migration 009's column comment still says 24 hours and was left as history — the migration is already applied, and no new migration was added. `create_invite` and `admin_query` deploy with the Supabase CLI; merging does not deploy them.

**Attribution & onboarding**
- **First-touch attribution** (`landing/attribution.js`, migration 051) — UTM, referrer, gclid/fbclid captured on first visit, written once at signup
- **Referral question moved to the signup form**, so every signup is asked. The post-signup questionnaire is removed: it only ever rendered on the organizer auto-create branch, and from 3 Mar to 25 Aug an Alpine double-init race usually routed that user to standalone instead — 16 organizers produced 2 answers
- **`send_welcome_email` now fires on organizer creation** rather than from the questionnaire's submit/skip handlers, which most organizers never reached

**Member experience**
- **First-run welcome modal** for newly joined members — who they joined, that money never moves through Booki, their real credit and win limits, how picks grade. Dismissal persists in `user_metadata`, not localStorage
- **Board fixes**: markets now load for *every* rendered row (previously only the first two sports, leaving the rest showing `—`), and futures render as their own block — 8 shortest prices with "View all N" — instead of a game row of em-dashes
- **Games board time chips**: Today / Tomorrow / All / This Week re-fetch lines for the games that chip shows. A league with 3+ games today used to leave tomorrow's rows as dashes. Opening a sport page no longer replaces the board's other markets.
- **Games board search (December 18, 2026)**: a team search loads odds for the matches on screen. The first three per league still fold behind Show More; Show More during a search reveals the rest of those matches on the board and loads their lines. With the search box empty, Show More still opens the sport page.
- **Game row is one definition** expanded into both the Games page and the sport page, which had drifted: the sport page was missing "More lines" and the lock overlay entirely
- **Odds buttons** stack line over price, price in the accent, no parentheses; all bet CTAs standardised at `--odds-height: 40px`

**Moneyline board (November 20, 2026, migration 066 — not applied)**
- College moneylines whose bookmaker names did not exactly match the event (Loyola (MD), E. Illinois, MVSU, Le Moyne, Ole Miss, and the rest of that slate) are stored again. DraftKings is preferred, then Fanatics, then the other books, and both sides come from the same book. The bookmaker key is `markets.bookmaker`.
- A missing moneyline, one older than 18 hours, or either side worse than -10000 shows "Off the board" and cannot be picked. A pick'em stays. The league header counts games; championship futures still show under the league.
- Apply migration 066 before deploying `sync_games`, `auto_refresh_games`, `submit_bet`, `submit_bets`, and `submit_parlay`.

**Futures settlement (November 20, 2026, migration 067 — not applied)**
- A future has no score. The score jobs leave it alone, and `sync_games` no longer marks it final three hours after the start time. Betting still closes at the start time. The event becomes final when a result is recorded
- A Booki admin records one winner at `/admin/` → Futures, or voids the whole event. Organizers cannot. The pick matches on the selection name, including a pick whose market row was deleted
- Singles are paid through `settle_bet_tx` and a futures leg inside a multi through `settle_parlay_tx`, once. Recording the same winner again does not pay a second time. There is no dead-heat payout
- A manual grade of an ordinary single now settles in the same request, so it is paid once including a retry. The event page does not offer Win (Home) / Win (Away) on a future
- The member's Track page shows a notice when a future settles. Dismissing it is stored on the account
- The organizer events list pages past PostgREST's 1000-row cap, so later futures are not cut off
- 063 is already live. Apply migration 068 before or with 067. Set `ADMIN_EMAILS` first, apply 067, then deploy `settle_outright` and `grade_bet`. **Deploying `grade_bet` before 067 breaks every manual grade.** Then deploy `sync_games`, `auto_refresh_games`, and `refresh_live_scores`. After that, `anon` and `authenticated` must not have EXECUTE on `settle_outright_tx`, `grade_and_settle_bet_tx`, `assert_futures_settler`, or `reverse_outright_tx`. Nothing in the migration settles an existing pick
- A wrong futures result is undone with `reverse_outright_tx(event_id, reason)` from `/admin/#/futures` (Undo result, then confirm). It reverses every settled pick on that future, including a multi, puts those picks back to accepted, and deletes the result. Record the correct winner after that

**One spread on the board (November 2026, migration 064 — not applied)**
- A moved spread was stored as a new row, so a game could show an old number (+11.5) while the latest feed was +12.5. Placing that pick returned 400 and the slip sometimes cleared with no message
- The board now shows the newest bettable moneyline, spread and total. The ingest overwrites that one row and marks the previous numbers not bettable, without deleting them. Migrations 062, 063, and 064 are applied (2026-12-04)
- *Last updated: December 29, 2026 - Super Bowl Squares PR 44 board and props fixes: zoom pan, period-card winners, reverse legend, readable initials, host-locks props, and `{n}% of pot` shares. December 29, 2026 - Super Bowl Squares Lock Only now lets the host randomize digits after claims freeze, and scored periods wait for digits before naming an unclaimed winner. December 29, 2026 - Super Bowl Squares skeptical QA fixes: one graded Props promo, readable Bold Halftime Call results, toast clearance on mobile sheets, disabled Confirm until identity is valid, Open for claims status, locked payout rules, pending selection restore, and Casual group note copy. Migration 073 and `squares-api` remain unapplied and undeployed. December 28, 2026 - Super Bowl Squares release flow now yields to open-square selection so guests can confirm or clear a pending claim. Desktop checkout stays in the right rail, axis labels share one gap, and Party Props is a 20-card game-day sheet (migration 073 and `squares-api` in repo, not applied or deployed; Netlify preview uses a local sandbox). December 24, 2026 - Merged main (PRs #37–#42) into the claims and pricing copy branch. Claims copy: append-only ledger wording, settle-ups in a couple of clicks with payments off Booki, and published per-head rates of $1–$9 off the homepage. Homepage hero, /features H1, and the homepage $5–$10 range are unchanged. send_welcome_email and send_followup_email need a manual redeploy for the email wording. December 18, 2026 - Games board search loads odds for the matches it shows, and Show More during a search stays on the board. December 16, 2026 - Three parlay leg results corrected in migration 072 (not applied; grade_result only, no ledger write) and grading confirms the final score with ESPN before it grades. December 16, 2026 - SEO bundle: three /vs pages retitled around competitor alternatives (PerHead.CR, RealBookies, Price Per Player), canonicals, og:url, JSON-LD, and the sitemap use clean URLs (34 unique locs; the cheapest pay-per-head post once), and .html paths 301 to them, including /blog/cheapest-pay-per-head-small-groups.html. December 15, 2026 - Unfinished legs of an early-lost multi-pick get their own result without a second settlement (migration 071, not applied). Admin Graded picks (read-only fixed views in admin_query; deploy the function by hand; no migration). December 14, 2026 - Read-only monitor_health edge function (counts and timestamps; deploy with --no-verify-jwt and set MONITOR_TOKEN). Dormant Booki 2027 brand kit (`landing/brand-2027.css`, textures, hidden `/_brand-2027` specimen). No live-page visual change. Canonical, og:url, JSON-LD, and the sitemap use clean URLs, and 26 .html paths 301 to them. December 12, 2026 - Marketing site V2 Distilled (draft, stacked on Sprint 1): homepage, features, blog, PPH, /vs, and bowl pool. Traditional PPH shown at $5–$10/member/week. No schema or edge-function changes. November 20, 2026 - Futures settle from one admin-recorded winner (migration 067, not applied). A manual single is paid through the settlement RPC. The organizer events list pages past 1000 rows. Games board shows one current spread/total/moneyline. A moved line updates that row instead of leaving the old number bettable (migration 064, not applied). A failed pick stays in the slip and shows an error. Invite expiry copy matches the server. QA pass fixes, attribution, member welcome, board loading, MLB props (migrations 052-058).*

**Player props — MLB (migrations 056–058)**
- **MLB props are priced and displayed but NOT bettable.** The Odds API quotes 39 MLB markets; balldontlie's `/mlb/v1/stats` returns 401 on the current plan, so nothing can be settled. `markets.bettable` is enforced at ingest, in all three submit endpoints, and in the UI
- **Multi-sport identity**: balldontlie numbers teams from 1 per sport and **29 of 30 MLB team ids collide with NFL ones**, so `bdl_teams`/`bdl_players` keys are now `(sport, id)` and `markets.subject_sport` keeps the FK a real constraint
- **Resolution from rosters, not names**: one `team_ids[]` call per game replaced ~20 per-player lookups that the rate limiter was refusing — resolution went from 10/20 to 20/20
- **Bounded, resumable runs**: `max_games` plus a wall-clock guard, after nine games in one pass exceeded the 150s worker ceiling
- Scheduled every 3h at `:25`; an unsettleable sport ingests each game once, so spend tracks new games rather than run frequency

### Super Bowl Squares Iteration 1 (December 27, 2026, not deployed)

- Free mobile-first web app at `/squares`. Create a board, publish with a Booki account, share the link. The create form keeps Board Name, Board Size, Optional Note, and the primary CTA above the fold; other rules sit in a collapsed Customize rules row. Guests multi-select squares on the grid and confirm from a sticky checkout bar. Default team names are AFC Champ and NFC Champ. Default board is 100 squares, Reverse off, Rollover on.
- Hosts can choose 100 / 50 / 25 squares before publish, turn Reverse on (75/25), and pick Rollover or Host keeps for unsold winners. The fourth milestone is labeled Final, and the board notes that Final includes overtime.
- Party Props is a 20-pick Super Bowl LXI sheet with PRE-GAME, GAME ACTION, HALFTIME SHOW, and POST-GAME sections. Closest guesses win the numeric props, Exact Winning Margin is the first tiebreaker, and the host can award a bonus point for a Bold Halftime Call. Other guests' picks stay hidden until the host locks props.
- On viewports wider than 640px, square checkout stays in the right rail and the bottom sticky bar is hidden. AFC and NFC labels use the same gap to the digit headers.
- The Your squares rail shows `Saved` until Name or Initials change. Graded props mark Correct, Missed, and Unpicked separately. A live or final board shows one Booki conversion card, and winning squares use gold while My Squares stay cyan.
- Tapping an open square from the release flow leaves release mode and opens the normal claim Confirm/Clear controls. Tapping that square again deselects it.
- Graded Props shows one Booki promo. Bold Halftime Call never displays the internal `graded` sentinel. Open boards say Open for claims. After lock, Reverse and unsold payout rules stay disabled. Desktop Confirm stays disabled until Name and Initials are valid, and a pending unconfirmed selection restores after refresh when those squares are still open.
- Lock Only freezes claims without assigning digits. The host can then Randomize 0–9. Digits locked / Numbers locked stay hidden while the axes are still `?`, and a scored period does not call a winner unclaimed until digits exist. Lock & Randomize on an open board still assigns digits immediately.
- Zoom pans the full grid, period cards highlight earlier winners, Reverse and unsold rules are explained on Create, guests see a tap hint and square limit, winning-number pills stay separate, and winner shares read `{n}% of pot`. After lock the header says unclaimed. Props say the host locks them, and Your Score uses the Party Leaderboard rank.
- Guests confirm a real Name and Initials before claiming squares or saving Party Props. Sandbox placeholders such as Guest 53 do not count. Editing Playing as … · Edit updates claimed-square initials and the Party Props leaderboard name immediately, including after lock.
- Checkout and Quarter Winners show selection counts and percentage shares only. Optional group notes are display text and are never parsed into dollar amounts. On desktop the sticky checkout CTA stays a natural button width; Clear is a distinct secondary control.
- New boards use a 6-character share code. The public link is `https://bookisports.com/squares/<code>`. Older `?slug=` and `?b=` links still open the board. The Squares page has a 1200×630 Open Graph card at `/squares/og-squares.png`, with a larger Booki logo, vertically centered left copy, and a clean 5×5 initials grid.
- Migration `073_super_bowl_squares.sql` and Edge Function `squares-api` are in the repo and are not applied or deployed. Netlify previews simulate the backend in `localStorage` until those land.
- Visual tokens live in `landing/squares/tokens.css`. The Phase 2 glass layer is `landing/squares/squares-glass.css`. Modals and sheets use a title plus SVG close header. On phones, the sticky checkout bar stacks into two rows with a single-line CTA.

### Sprint 1: Signup opens Create Account

- Logged-out **Get Started Free**, **Upgrade to Pro**, and **Start Pro** links go to `/dashboard/?mode=signup`. `/dashboard/` still returns HTTP 200. With no session, the page forwards `mode` (and an invite code, when the URL has one) to `login.html`, which opens Create Account for `mode=signup`. Log In links stay on the Log In form. A signed-in visit stays in the dashboard. `?invite=` still opens the player join flow.
- Help's Free vs Pro page states Pro as $49.99/month on the web. The old App Store price is gone.
- `/cfb-bowl-pool` is the bowl-pool and CFP pick'em page. `/bowl-pool` and `/cfp-bowl-pool` 301 there. Pro leads at $49.99/month; Free for up to 3 members is the secondary signup link. Both go to `/dashboard/?mode=signup`.
- The best-PPH blog post links the five clean `/vs/` pages and uses Start Pro — $49.99/month (signup, not a free CTA) after the comparison table and in the closing section.
- `/pph-software-alternative.html` and the five `/vs/*.html` URLs 301 to the clean path. The HTML files stay on disk so the clean URL still returns 200.
- Marketing canonicals, `og:url`, JSON-LD, and `landing/sitemap.xml` use clean paths (34 unique locs). The other `.html` URLs 301 to those paths, including `/blog/cheapest-pay-per-head-small-groups.html` → `/blog/cheapest-pay-per-head-small-groups`. The new post is the cheapest pay-per-head rates piece for small groups.
- PerHead.CR, RealBookies, and Price Per Player comparison pages are titled as alternatives. Ace Per Head and PayPerHead.com stay "Booki vs …".
- While invites are still open, the same Get started view offers Nudge friends to join. Send nudge copies the message (and a shareable invite link when there is one) and can hand it to the Web Share sheet. It does not send email or text.
- The organizer dashboard and welcome route show a first-week checklist: create a group, invite friends, make a first pick. Progress comes from the organizer record, active invites, joined members, and whether any pick exists. Create group, Invite friends, and Make a pick use the existing setup, invite modal, and events board. A finished checklist does not say the invite step is still open.
- A refused invite no longer sticks to later bare visits. Log In and Sign Up on that screen clear it. Landing pages forward `?invite=` onto the dashboard and login links. Pending Invites counts only invites that are still open: expired link invites sit in a collapsed Expired section, and an email that already belongs to a joined member is left off the list. The welcome screen and an empty dashboard offer Invite friends.

### Phase 22: RLS on agreements and idempotency keys

- **Migration 061, not applied yet.** `user_agreements` and `idempotency_keys` had RLS off and full grants to `anon` and `authenticated`, so the public anon key could read, write, and truncate both. 061 turns RLS on, keeps own-row select/insert on agreements, and leaves idempotency keys to `service_role` only
- **No app changes.** Edge functions already use the service-role client in `_shared/idempotency.ts`. The iOS agreement write uses the signed-in user JWT, which the insert policy allows
- **Local proof:** `scripts/test-061-rls.sh` runs 061 twice on a throwaway Postgres 17, including the rollback. It does not connect to the hosted project

### Early-loss parlay legs

- A multi-pick still loses as soon as one leg loses, and that settlement is not paid again
- Legs that had not finished yet now receive their own win, loss, push, or void once the game is final. The ticket stays settled
- Migration `071_backfill_settled_parlay_leg_results.sql` fills the 23 legs that already have scores. It is not applied. It does not write a ledger row. Seven legs with no score are left blank

### Three leg results graded from stale scores

- On December 16, 2026 three already-settled parlay legs were graded from a stored final that was not ESPN's: Michigan Wolverines +2.5 (win, should be loss), Philadelphia Flyers moneyline (push, should be loss), Pittsburgh Penguins moneyline (push, should be win). Each ticket had already lost, with one settlement, so the payout stays the same
- Migration `072_correct_three_parlay_leg_results.sql` sets `grade_result` on those three rows only. It is not applied. It does not write a ledger row, a settlement, a balance, or a game score. Re-running it changes nothing
- Grading now asks ESPN's scoreboard before it uses a stored final. A matching final grades as before. A different final, a board that cannot be reached, or a game that cannot be matched leaves the pick ungraded until the next run. The organizer's manual grade is unchanged

### Branding & Design System
- **App Icon**: Custom Booki wordmark on electric cyan background (1024x1024)
- **Launch Screen**: Electric cyan background → SwiftUI loading view with logo and spinner
- **In-App Logo**: `Image("BookiLogo")` available via asset catalog
- **Design System**: `Booki/DESIGN_SYSTEM.md` — colors, typography, spacing, components
- **Primary Accent**: Electric cyan `#00F5D4`
- **Font**: System (SF Pro), monospaced digits for odds
- **2027 brand kit (dormant)**: `landing/brand-2027.css` (`--b27-*`) and twelve grain-locked textures in `landing/assets/brand-2027/`. Hidden specimen at `/_brand-2027`, `noindex`, not linked from the live site. Live pages are unchanged.

---

## Technical Details

### Tech Stack
- **Platform**: iOS 18.0+
- **Language**: Swift 6.0 (strict concurrency enabled)
- **UI Framework**: SwiftUI
- **Local Storage**: SwiftData
- **Cloud Backend**: Supabase (Postgres + Auth + Realtime + Edge Functions)
- **Payments**: Stripe (subscription checkout, customer portal, webhooks)
- **Transactional Email**: Resend (SMTP relay via `noreply@bookisports.com`)
- **Edge Functions**: Deno/TypeScript (12+ functions for server-authoritative operations)
- **Landing Page**: Static HTML/CSS/JS
- **Domain**: bookisports.com (DNS via GoDaddy)
- **Architecture**: MVVM with Services layer

### Styling System

All colors come from `Theme.swift`:
```swift
Theme.background       // Dark background
Theme.cardBackground   // Slightly lighter cards
Theme.accent          // Gold/yellow accent color
Theme.textPrimary     // White text
Theme.textSecondary   // Gray text
Theme.success         // Green (wins)
Theme.danger          // Red (losses)
Theme.warning         // Orange (alerts)
```

### Database Schema

The Supabase database has these tables:
- `bookies` - Bookie accounts (linked to auth.users), includes `manual_bet_acceptance` and `manual_bet_grading` toggles
- `players` - Player records (belong to a bookie)
- `events` - Sporting events (shared across bookies when `bookie_id` is NULL)
- `markets` - Betting lines on events
- `bets` - All bets placed, includes `policy_violation_reason` for review queue
- `ledger_entries` - Financial transactions
- `acceptance_policies` - Bet acceptance rules (stake limits, parlay rules, new player thresholds)
- `user_agreements` - Terms of Service acceptances (immutable). Migration 061 enables RLS: an authenticated user can select and insert only their own row. No update or delete
- `idempotency_keys` - Deduplication for Edge Functions. Migration 061 enables RLS with no policies and revokes anon/authenticated grants, so only `service_role` can use the table
- `squares_boards`, `squares_cells`, `squares_prop_entries`, `squares_official_prop_results`, `squares_live_score_cache` - Isolated Super Bowl Squares tables (migration 073, not applied). No FKs to core Booki tables. Public access goes through `squares-api`.
- `audit_events` - Audit trail for all bet actions

Most tables have `bookie_id` for multi-tenant isolation. Exception: `events` table has nullable `bookie_id` - shared events (NULL) are visible to all bookies.

### Edge Functions

Server-authoritative functions running on Supabase (Deno/TypeScript):

| Function | Purpose |
|----------|---------|
| `submit_bet` | Player submits a single bet (validates event, applies acceptance policy) |
| `submit_parlay` | Player submits a parlay bet (validates all legs, applies parlay policy) |
| `accept_bet` | Bookie accepts a pending bet (when manual mode enabled) |
| `grade_bet` | Organizer grades a single as win/loss/push/void and settles it through `settle_bet_tx`. Refuses a future. A parlay leg is graded only |
| `settle_outright` | Admin-only. Records one futures winner for every book and settles the open picks. Same allowlist as `admin_query` (`ADMIN_EMAILS`) |
| `settle_bet` | Bookie settles bet (creates ledger entry atomically) |
| `adjust_balance` | Bookie adjusts player balance with reason |
| `reverse_settlement` | Bookie undoes a settlement (creates reversal entry) |
| `override_grade` | Bookie changes a grade (auto-reverses if settled) |
| `auto_refresh_games` | Cron job: fetches scores and auto-grades bets when games finalize, after ESPN confirms the final (hourly) |
| `refresh_live_scores` | Smart scores-only refresh every 5 min. Grades a just-final game only when ESPN's score matches |
| `sync_games` | Fetches odds/events from The Odds API, updates markets |
| `grade_player_props` | Grades NFL player props from a balldontlie box score. Singles settle through `settle_bet_tx` |
| `grade_dry_run` | Admin-only read. Reports what grading would do, including an ESPN mismatch, and writes nothing |
| `monitor_health` | Read-only monitor snapshot (counts and timestamps). `x-monitor-token` / `MONITOR_TOKEN`. Deploy with `--no-verify-jwt`. Not deployed by merging |
| `squares-api` | Isolated Super Bowl Squares + Party Props API. Deploy with `--no-verify-jwt` after migration 073. Not deployed by merging |
| `delete_account` | Cancels Stripe subscription, deletes bookie data atomically, removes auth user |

All functions validate JWT auth, check idempotency, and emit audit events. `monitor_health` is the exception: it is a read-only GET authenticated with `MONITOR_TOKEN`, deployed with `--no-verify-jwt`. See `supabase/functions/monitor_health/README.md`.

`claim_invite` and `claim_player` take the caller from the user JWT. A body `auth_user_id` that names someone else is rejected. With no user JWT, the body id is accepted only for an account that has not confirmed its email and is not an organizer, and that request does not confirm the email. The web dashboard sends the session access token on `claim_invite`. iOS signup still sends the anon key (`tasks/ios-pending.md`, B14).

---

## Saved for Future

### Enhanced Features
- Push notifications for line movements
- Batch settlement for multiple players
- Player notifications when bets grade
- Settlement reminders and scheduling

---

## Quick Reference

### Key Files to Know
| File | Purpose |
|------|---------|
| `BookiApp.swift` | App setup, dependency injection |
| `ContentView.swift` | Main tab navigation |
| `AuthGateView.swift` | Login routing |
| `Theme.swift` | All colors and styling |
| `AuthManager.swift` | Login/logout state |
| `SyncService.swift` | Cloud sync coordinator |

---

*Last updated: December 29, 2026 - Super Bowl Squares PR 44 board and props fixes: zoom pan, period-card winners, reverse legend, readable initials, host-locks props, and `{n}% of pot` shares. December 29, 2026 - Super Bowl Squares Lock Only now lets the host randomize digits after claims freeze, and scored periods wait for digits before naming an unclaimed winner. December 29, 2026 - Super Bowl Squares skeptical QA fixes: one graded Props promo, readable Bold Halftime Call results, toast clearance on mobile sheets, disabled Confirm until identity is valid, Open for claims status, locked payout rules, pending selection restore, and Casual group note copy. Migration 073 and `squares-api` remain unapplied and undeployed. December 28, 2026 - Super Bowl Squares release flow now yields to open-square selection so guests can confirm or clear a pending claim. Desktop checkout stays in the right rail, axis labels share one gap, and Party Props is a 20-card game-day sheet (migration 073 and `squares-api` in repo, not applied or deployed; Netlify preview uses a local sandbox). December 24, 2026 - Merged main (PRs #37–#42) into the claims and pricing copy branch. Claims copy: append-only ledger wording, settle-ups in a couple of clicks with payments off Booki, and published per-head rates of $1–$9 off the homepage. Homepage hero, /features H1, and the homepage $5–$10 range are unchanged. send_welcome_email and send_followup_email need a manual redeploy for the email wording. December 18, 2026 - Games board search loads odds for the matches it shows, and Show More during a search stays on the board. December 16, 2026 - Three parlay leg results corrected in migration 072 (not applied; grade_result only, no ledger write) and grading confirms the final score with ESPN before it grades. December 16, 2026 - SEO bundle: three /vs pages retitled around competitor alternatives (PerHead.CR, RealBookies, Price Per Player), canonicals, og:url, JSON-LD, and the sitemap use clean URLs (34 unique locs; the cheapest pay-per-head post once), and .html paths 301 to them, including /blog/cheapest-pay-per-head-small-groups.html. December 15, 2026 - Unfinished legs of an early-lost multi-pick get their own result without a second settlement (migration 071, not applied). Admin Graded picks (read-only fixed views in admin_query; deploy the function by hand; no migration). December 14, 2026 - Read-only monitor_health edge function (counts and timestamps; deploy with --no-verify-jwt and set MONITOR_TOKEN). Dormant Booki 2027 brand kit (`landing/brand-2027.css`, textures, hidden `/_brand-2027` specimen). No live-page visual change. Canonical, og:url, JSON-LD, and the sitemap use clean URLs, and 26 .html paths 301 to them. December 12, 2026 - Marketing site V2 Distilled (draft, stacked on Sprint 1): homepage, features, blog, PPH, /vs, and bowl pool. Traditional PPH shown at $5–$10/member/week. No schema or edge-function changes. November 20, 2026 - Futures settle from one admin-recorded winner (migration 067, not applied; apply 063 first). A manual single is paid through settle_bet_tx. The organizer events list pages past 1000 rows. Migration 061 is applied: it enables RLS on user_agreements and idempotency_keys and revokes anon/authenticated grants. Web delete-account confirmation is one screen that states the consequences (Stripe cancel with no refund when a Stripe subscription is on file, the group and its members) before DELETE is typed. Invite expiry copy matches the server: addressed invites don't expire, link invites last 7 days, the invite email links to bookisports.com. QA pass fixes (invite lookup rebuilt, loading guards, signup UX), first-touch attribution, referral moved to signup form, member welcome modal, board market loading + futures view, shared game row, MLB player props shown but not bettable (migrations 052-058). Games board shows one current spread/total/moneyline (migration 064, applied 2026-12-04). Player props grade from the player's stat instead of settling as a push, and a multi-pick with a voided leg is repriced over the legs that remain. A bet or parlay ticket can have one active settlement (migration 063, applied 2026-12-04). Migration 062 (prop snapshot columns) applied 2026-12-04. Past bets are not rewritten.*
