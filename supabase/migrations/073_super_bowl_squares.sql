-- ============================================================================
-- Migration 073: Super Bowl Squares (isolated)
--
-- NOT APPLIED. Apply by hand after review. Do not run from CI.
--
-- Five tables with zero foreign keys, triggers, or joins to core Booki
-- tables (bookies, players, bets, events, ledger_entries, and the rest).
-- host_user_id is a bare uuid. Squares never reads public.profiles.
--
-- Direct anon writes are denied. Authenticated hosts may SELECT their own
-- squares_boards rows. Every public read and mutation goes through the
-- squares-api Edge Function (service role) plus the RPCs below.
--
-- Re-runnable: IF NOT EXISTS, DROP POLICY IF EXISTS, CREATE OR REPLACE.
-- ============================================================================

CREATE TABLE IF NOT EXISTS public.squares_boards (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    slug text NOT NULL UNIQUE,
    host_user_id uuid NOT NULL,
    host_display_name text NOT NULL,
    title text NOT NULL,
    team_top text NOT NULL DEFAULT 'AFC Champ',
    team_left text NOT NULL DEFAULT 'NFC Champ',
    group_note text,
    max_squares_per_guest integer,
    include_party_props boolean NOT NULL DEFAULT true,
    board_size integer NOT NULL DEFAULT 100,
    reverse_enabled boolean NOT NULL DEFAULT false,
    unsold_rule text NOT NULL DEFAULT 'rollover',
    status text NOT NULL DEFAULT 'open',
    top_digits integer[],
    left_digits integer[],
    locked_at timestamptz,
    props_locked_at timestamptz,
    scores jsonb NOT NULL DEFAULT '{}'::jsonb,
    prop_results jsonb NOT NULL DEFAULT '{}'::jsonb,
    prop_manual_overrides jsonb NOT NULL DEFAULT '{}'::jsonb,
    version bigint NOT NULL DEFAULT 1,
    created_at timestamptz NOT NULL DEFAULT now(),
    updated_at timestamptz NOT NULL DEFAULT now(),
    CONSTRAINT squares_boards_status_check CHECK (status IN ('open', 'locked', 'final')),
    CONSTRAINT squares_boards_max_squares_check CHECK (
        max_squares_per_guest IS NULL OR max_squares_per_guest > 0
    ),
    -- New boards use a 6-character code from 23456789abcdefghjkmnpqrstuvwxyz.
    -- The check still accepts older hyphenated slugs so existing rows stay valid.
    CONSTRAINT squares_boards_slug_check CHECK (slug ~ '^[a-z0-9][a-z0-9-]{2,62}$'),
    CONSTRAINT squares_boards_size_check CHECK (board_size IN (25, 50, 100)),
    CONSTRAINT squares_boards_unsold_check CHECK (unsold_rule IN ('rollover', 'host_keeps'))
);

ALTER TABLE public.squares_boards ADD COLUMN IF NOT EXISTS board_size integer NOT NULL DEFAULT 100;
ALTER TABLE public.squares_boards ADD COLUMN IF NOT EXISTS reverse_enabled boolean NOT NULL DEFAULT false;
ALTER TABLE public.squares_boards ADD COLUMN IF NOT EXISTS unsold_rule text NOT NULL DEFAULT 'rollover';
DO $$
BEGIN
    IF NOT EXISTS (
        SELECT 1 FROM pg_constraint WHERE conname = 'squares_boards_size_check'
    ) THEN
        ALTER TABLE public.squares_boards
            ADD CONSTRAINT squares_boards_size_check CHECK (board_size IN (25, 50, 100));
    END IF;
    IF NOT EXISTS (
        SELECT 1 FROM pg_constraint WHERE conname = 'squares_boards_unsold_check'
    ) THEN
        ALTER TABLE public.squares_boards
            ADD CONSTRAINT squares_boards_unsold_check CHECK (unsold_rule IN ('rollover', 'host_keeps'));
    END IF;
END $$;

CREATE INDEX IF NOT EXISTS squares_boards_host_user_id_idx
    ON public.squares_boards (host_user_id, created_at DESC);

CREATE TABLE IF NOT EXISTS public.squares_cells (
    board_id uuid NOT NULL REFERENCES public.squares_boards(id) ON DELETE CASCADE,
    row_idx integer NOT NULL,
    col_idx integer NOT NULL,
    guest_token text,
    guest_name text,
    guest_initials text,
    claimed_at timestamptz,
    PRIMARY KEY (board_id, row_idx, col_idx),
    CONSTRAINT squares_cells_row_check CHECK (row_idx >= 0 AND row_idx <= 9),
    CONSTRAINT squares_cells_col_check CHECK (col_idx >= 0 AND col_idx <= 9)
);

CREATE INDEX IF NOT EXISTS squares_cells_guest_idx
    ON public.squares_cells (board_id, guest_token);

CREATE TABLE IF NOT EXISTS public.squares_prop_entries (
    board_id uuid NOT NULL REFERENCES public.squares_boards(id) ON DELETE CASCADE,
    guest_token text NOT NULL,
    guest_name text NOT NULL,
    picks jsonb NOT NULL DEFAULT '{}'::jsonb,
    tiebreaker_total integer,
    submitted_at timestamptz NOT NULL DEFAULT now(),
    updated_at timestamptz NOT NULL DEFAULT now(),
    PRIMARY KEY (board_id, guest_token)
);

CREATE TABLE IF NOT EXISTS public.squares_official_prop_results (
    id text PRIMARY KEY DEFAULT 'super-bowl-lxi',
    results jsonb NOT NULL DEFAULT '{}'::jsonb,
    updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.squares_live_score_cache (
    id text PRIMARY KEY DEFAULT 'super-bowl-lxi',
    espn_event_id text,
    payload jsonb NOT NULL DEFAULT '{}'::jsonb,
    fetched_at timestamptz
);

INSERT INTO public.squares_official_prop_results (id, results)
VALUES ('super-bowl-lxi', '{}'::jsonb)
ON CONFLICT (id) DO NOTHING;

INSERT INTO public.squares_live_score_cache (id, payload)
VALUES ('super-bowl-lxi', '{}'::jsonb)
ON CONFLICT (id) DO NOTHING;

-- ----------------------------------------------------------------------------
-- RLS
-- ----------------------------------------------------------------------------

ALTER TABLE public.squares_boards ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.squares_cells ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.squares_prop_entries ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.squares_official_prop_results ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.squares_live_score_cache ENABLE ROW LEVEL SECURITY;

ALTER TABLE public.squares_boards NO FORCE ROW LEVEL SECURITY;
ALTER TABLE public.squares_cells NO FORCE ROW LEVEL SECURITY;
ALTER TABLE public.squares_prop_entries NO FORCE ROW LEVEL SECURITY;
ALTER TABLE public.squares_official_prop_results NO FORCE ROW LEVEL SECURITY;
ALTER TABLE public.squares_live_score_cache NO FORCE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS squares_boards_select_own ON public.squares_boards;
CREATE POLICY squares_boards_select_own ON public.squares_boards
    FOR SELECT
    TO authenticated
    USING (host_user_id = auth.uid());

REVOKE ALL ON TABLE public.squares_boards FROM PUBLIC, anon, authenticated;
REVOKE ALL ON TABLE public.squares_cells FROM PUBLIC, anon, authenticated;
REVOKE ALL ON TABLE public.squares_prop_entries FROM PUBLIC, anon, authenticated;
REVOKE ALL ON TABLE public.squares_official_prop_results FROM PUBLIC, anon, authenticated;
REVOKE ALL ON TABLE public.squares_live_score_cache FROM PUBLIC, anon, authenticated;

GRANT SELECT ON TABLE public.squares_boards TO authenticated;
GRANT ALL ON TABLE public.squares_boards TO service_role;
GRANT ALL ON TABLE public.squares_cells TO service_role;
GRANT ALL ON TABLE public.squares_prop_entries TO service_role;
GRANT ALL ON TABLE public.squares_official_prop_results TO service_role;
GRANT ALL ON TABLE public.squares_live_score_cache TO service_role;

-- ----------------------------------------------------------------------------
-- Version bump helper (service role / RPC owner only)
-- ----------------------------------------------------------------------------

CREATE OR REPLACE FUNCTION public.squares_bump_version(p_board_id uuid)
RETURNS bigint
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
    next_version bigint;
BEGIN
    UPDATE public.squares_boards
       SET version = version + 1,
           updated_at = now()
     WHERE id = p_board_id
     RETURNING version INTO next_version;
    RETURN next_version;
END;
$$;

-- ----------------------------------------------------------------------------
-- Atomic claim. Returns jsonb { ok, error?, row?, col?, version? }.
-- Conflict and max-squares are returned, not raised, so the Edge Function
-- can map them to HTTP 409 without parsing exception text.
-- ----------------------------------------------------------------------------

CREATE OR REPLACE FUNCTION public.squares_claim_cells(
    p_slug text,
    p_guest_token text,
    p_guest_name text,
    p_guest_initials text,
    p_cells jsonb
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
    board public.squares_boards%ROWTYPE;
    cell jsonb;
    r integer;
    c integer;
    existing public.squares_cells%ROWTYPE;
    already integer;
    adding integer := 0;
    rows_count integer;
    cols_count integer;
    next_version bigint;
    taken jsonb := '[]'::jsonb;
BEGIN
    IF p_guest_token IS NULL OR length(trim(p_guest_token)) < 8 THEN
        RETURN jsonb_build_object('ok', false, 'error', 'guest_token');
    END IF;
    IF p_guest_name IS NULL OR length(trim(p_guest_name)) < 1 THEN
        RETURN jsonb_build_object('ok', false, 'error', 'guest_name');
    END IF;
    IF p_cells IS NULL OR jsonb_typeof(p_cells) <> 'array' OR jsonb_array_length(p_cells) < 1 THEN
        RETURN jsonb_build_object('ok', false, 'error', 'empty');
    END IF;

    SELECT * INTO board
      FROM public.squares_boards
     WHERE slug = lower(trim(p_slug))
     FOR UPDATE;

    IF NOT FOUND THEN
        RETURN jsonb_build_object('ok', false, 'error', 'not_found');
    END IF;
    IF board.status <> 'open' THEN
        RETURN jsonb_build_object('ok', false, 'error', 'locked');
    END IF;

    rows_count := CASE WHEN COALESCE(board.board_size, 100) IN (25, 50) THEN 5 ELSE 10 END;
    cols_count := CASE WHEN COALESCE(board.board_size, 100) = 25 THEN 5 ELSE 10 END;

    SELECT count(*) INTO already
      FROM public.squares_cells
     WHERE board_id = board.id
       AND guest_token = p_guest_token;

    FOR cell IN SELECT value FROM jsonb_array_elements(p_cells)
    LOOP
        r := (cell->>'row')::integer;
        c := (cell->>'col')::integer;
        IF r IS NULL OR c IS NULL OR r < 0 OR r >= rows_count OR c < 0 OR c >= cols_count THEN
            RETURN jsonb_build_object('ok', false, 'error', 'coords');
        END IF;

        SELECT * INTO existing
          FROM public.squares_cells
         WHERE board_id = board.id
           AND row_idx = r
           AND col_idx = c
         FOR UPDATE;

        IF NOT FOUND THEN
            RETURN jsonb_build_object('ok', false, 'error', 'coords');
        END IF;

        IF existing.guest_token IS NOT NULL AND existing.guest_token <> p_guest_token THEN
            taken := taken || jsonb_build_array(jsonb_build_object('row', r, 'col', c));
        END IF;

        IF existing.guest_token IS NULL THEN
            adding := adding + 1;
        END IF;
    END LOOP;

    IF jsonb_array_length(taken) > 0 THEN
        RETURN jsonb_build_object(
            'ok', false,
            'error', 'conflict',
            'row', (taken->0->>'row')::integer,
            'col', (taken->0->>'col')::integer,
            'taken', taken
        );
    END IF;

    IF board.max_squares_per_guest IS NOT NULL
       AND already + adding > board.max_squares_per_guest THEN
        RETURN jsonb_build_object('ok', false, 'error', 'max_squares');
    END IF;

    FOR cell IN SELECT value FROM jsonb_array_elements(p_cells)
    LOOP
        r := (cell->>'row')::integer;
        c := (cell->>'col')::integer;
        UPDATE public.squares_cells
           SET guest_token = p_guest_token,
               guest_name = trim(p_guest_name),
               guest_initials = upper(trim(p_guest_initials)),
               claimed_at = COALESCE(claimed_at, now())
         WHERE board_id = board.id
           AND row_idx = r
           AND col_idx = c
           AND (guest_token IS NULL OR guest_token = p_guest_token);
    END LOOP;

    next_version := public.squares_bump_version(board.id);
    RETURN jsonb_build_object('ok', true, 'version', next_version);
END;
$$;

CREATE OR REPLACE FUNCTION public.squares_unclaim_cell(
    p_slug text,
    p_guest_token text,
    p_row integer,
    p_col integer
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
    board public.squares_boards%ROWTYPE;
    existing public.squares_cells%ROWTYPE;
    next_version bigint;
BEGIN
    SELECT * INTO board
      FROM public.squares_boards
     WHERE slug = lower(trim(p_slug))
     FOR UPDATE;

    IF NOT FOUND THEN
        RETURN jsonb_build_object('ok', false, 'error', 'not_found');
    END IF;
    IF board.status <> 'open' THEN
        RETURN jsonb_build_object('ok', false, 'error', 'locked');
    END IF;

    SELECT * INTO existing
      FROM public.squares_cells
     WHERE board_id = board.id
       AND row_idx = p_row
       AND col_idx = p_col
     FOR UPDATE;

    IF NOT FOUND THEN
        RETURN jsonb_build_object('ok', false, 'error', 'coords');
    END IF;
    IF existing.guest_token IS NULL OR existing.guest_token <> p_guest_token THEN
        RETURN jsonb_build_object('ok', false, 'error', 'not_owner');
    END IF;

    UPDATE public.squares_cells
       SET guest_token = NULL,
           guest_name = NULL,
           guest_initials = NULL,
           claimed_at = NULL
     WHERE board_id = board.id
       AND row_idx = p_row
       AND col_idx = p_col;

    next_version := public.squares_bump_version(board.id);
    RETURN jsonb_build_object('ok', true, 'version', next_version);
END;
$$;

CREATE OR REPLACE FUNCTION public.squares_lock_board(
    p_slug text,
    p_host_user_id uuid,
    p_randomize boolean,
    p_top_digits integer[],
    p_left_digits integer[]
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
    board public.squares_boards%ROWTYPE;
    next_version bigint;
BEGIN
    SELECT * INTO board
      FROM public.squares_boards
     WHERE slug = lower(trim(p_slug))
     FOR UPDATE;

    IF NOT FOUND THEN
        RETURN jsonb_build_object('ok', false, 'error', 'not_found');
    END IF;
    IF board.host_user_id <> p_host_user_id THEN
        RETURN jsonb_build_object('ok', false, 'error', 'forbidden');
    END IF;
    IF board.status <> 'open' THEN
        -- Lock Only freezes claims without digits. A later randomize can
        -- still assign them. Digits that are already set stay frozen.
        IF p_randomize AND board.top_digits IS NULL AND board.left_digits IS NULL THEN
            IF p_top_digits IS NULL OR p_left_digits IS NULL
               OR array_length(p_top_digits, 1) <> 10
               OR array_length(p_left_digits, 1) <> 10 THEN
                RETURN jsonb_build_object('ok', false, 'error', 'digits');
            END IF;
            UPDATE public.squares_boards
               SET top_digits = p_top_digits,
                   left_digits = p_left_digits
             WHERE id = board.id;
            next_version := public.squares_bump_version(board.id);
            RETURN jsonb_build_object('ok', true, 'version', next_version);
        END IF;
        RETURN jsonb_build_object('ok', false, 'error', 'already_locked');
    END IF;

    IF p_randomize THEN
        IF p_top_digits IS NULL OR p_left_digits IS NULL
           OR array_length(p_top_digits, 1) <> 10
           OR array_length(p_left_digits, 1) <> 10 THEN
            RETURN jsonb_build_object('ok', false, 'error', 'digits');
        END IF;
        UPDATE public.squares_boards
           SET status = 'locked',
               top_digits = p_top_digits,
               left_digits = p_left_digits,
               locked_at = now()
         WHERE id = board.id;
    ELSE
        UPDATE public.squares_boards
           SET status = 'locked',
               locked_at = now()
         WHERE id = board.id;
    END IF;

    next_version := public.squares_bump_version(board.id);
    RETURN jsonb_build_object('ok', true, 'version', next_version);
END;
$$;

-- ----------------------------------------------------------------------------
-- Guest display identity. Updates every claimed square and the Party Props
-- row for this guest_token. Allowed after lock: names on existing claims
-- can still change. Does not create a claim or a props entry.
-- ----------------------------------------------------------------------------

CREATE OR REPLACE FUNCTION public.squares_update_guest_identity(
    p_slug text,
    p_guest_token text,
    p_guest_name text,
    p_guest_initials text
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
    board public.squares_boards%ROWTYPE;
    cells_updated integer := 0;
    props_updated integer := 0;
    next_version bigint;
BEGIN
    IF p_guest_token IS NULL OR length(trim(p_guest_token)) < 8 THEN
        RETURN jsonb_build_object('error', 'guest_token');
    END IF;
    IF p_guest_name IS NULL OR length(trim(p_guest_name)) = 0 THEN
        RETURN jsonb_build_object('error', 'guest_name');
    END IF;
    IF p_guest_initials IS NULL OR length(trim(p_guest_initials)) < 2 THEN
        RETURN jsonb_build_object('error', 'guest_initials');
    END IF;

    SELECT * INTO board FROM public.squares_boards WHERE slug = p_slug;
    IF NOT FOUND THEN
        RETURN jsonb_build_object('error', 'not_found');
    END IF;

    UPDATE public.squares_cells
       SET guest_name = trim(p_guest_name),
           guest_initials = upper(trim(p_guest_initials))
     WHERE board_id = board.id
       AND guest_token = p_guest_token;
    GET DIAGNOSTICS cells_updated = ROW_COUNT;

    UPDATE public.squares_prop_entries
       SET guest_name = trim(p_guest_name),
           updated_at = now()
     WHERE board_id = board.id
       AND guest_token = p_guest_token;
    GET DIAGNOSTICS props_updated = ROW_COUNT;

    next_version := public.squares_bump_version(board.id);
    RETURN jsonb_build_object(
        'ok', true,
        'version', next_version,
        'cells_updated', cells_updated,
        'props_updated', props_updated
    );
END;
$$;

REVOKE ALL ON FUNCTION public.squares_bump_version(uuid) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.squares_claim_cells(text, text, text, text, jsonb) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.squares_unclaim_cell(text, text, integer, integer) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.squares_lock_board(text, uuid, boolean, integer[], integer[]) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.squares_update_guest_identity(text, text, text, text) FROM PUBLIC, anon, authenticated;

GRANT EXECUTE ON FUNCTION public.squares_bump_version(uuid) TO service_role;
GRANT EXECUTE ON FUNCTION public.squares_claim_cells(text, text, text, text, jsonb) TO service_role;
GRANT EXECUTE ON FUNCTION public.squares_unclaim_cell(text, text, integer, integer) TO service_role;
GRANT EXECUTE ON FUNCTION public.squares_lock_board(text, uuid, boolean, integer[], integer[]) TO service_role;
GRANT EXECUTE ON FUNCTION public.squares_update_guest_identity(text, text, text, text) TO service_role;

COMMENT ON TABLE public.squares_boards IS
    'Isolated Super Bowl Squares boards. No FK to core Booki tables.';
COMMENT ON TABLE public.squares_cells IS
    '10x10 claims for a squares board. Cascades from squares_boards only.';
COMMENT ON TABLE public.squares_prop_entries IS
    'Party Props picks. Hidden from other guests until props_locked_at is set.';
