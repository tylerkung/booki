/**
 * Real Squares API + adapter selection.
 * Production bookisports.com always uses Supabase unless ?demo=1.
 * Preview hosts fall back to MockSquaresAdapter on ?demo=1 or a 404/network miss.
 */
(function (root) {
  const SUPABASE_URL = 'https://vstfauqufwpdytmvjyfz.supabase.co';
  const SUPABASE_ANON_KEY = 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6InZzdGZhdXF1ZndwZHl0bXZqeWZ6Iiwicm9sZSI6ImFub24iLCJpYXQiOjE3NjkyMjcwNjcsImV4cCI6MjA4NDgwMzA2N30.uwimFkR3pN8BODjjM5KnusptdZz_vcrxKnK_2LKfZHI';
  const FN = SUPABASE_URL + '/functions/v1/squares-api';

  function isProdHost() {
    const host = (root.location && root.location.hostname) || '';
    return host === 'bookisports.com' || host === 'www.bookisports.com';
  }

  function wantsDemo() {
    const params = new URLSearchParams((root.location && root.location.search) || '');
    return params.get('demo') === '1';
  }

  function isPreviewHost() {
    const host = (root.location && root.location.hostname) || '';
    return host === 'localhost' || host === '127.0.0.1' || host.endsWith('.netlify.app') || host.endsWith('.local');
  }

  function SquaresSupabaseAuth() {
    this.client = null;
    if (root.supabase && root.supabase.createClient) {
      this.client = root.supabase.createClient(SUPABASE_URL, SUPABASE_ANON_KEY, {
        auth: { persistSession: true, detectSessionInUrl: true, autoRefreshToken: true },
      });
    }
  }

  SquaresSupabaseAuth.prototype.getSession = async function () {
    if (!this.client) return null;
    const { data } = await this.client.auth.getSession();
    return data.session || null;
  };

  SquaresSupabaseAuth.prototype.signUp = async function (opts) {
    if (!this.client) return { data: { session: null }, error: { message: 'Auth is unavailable' } };
    return this.client.auth.signUp({
      email: opts.email,
      password: opts.password,
      options: {
        data: { display_name: opts.displayName },
        emailRedirectTo: root.location.origin + '/squares/?resume_publish=1',
      },
    });
  };

  SquaresSupabaseAuth.prototype.signIn = async function (opts) {
    if (!this.client) return { data: { session: null }, error: { message: 'Auth is unavailable' } };
    return this.client.auth.signInWithPassword({ email: opts.email, password: opts.password });
  };

  SquaresSupabaseAuth.prototype.clearSession = async function () {
    if (!this.client) return { error: null };
    return this.client.auth.signOut({ scope: 'local' });
  };

  SquaresSupabaseAuth.prototype.resend = async function (email) {
    if (!this.client) return { error: { message: 'Auth is unavailable' } };
    return this.client.auth.resend({
      type: 'signup',
      email: email,
      options: { emailRedirectTo: root.location.origin + '/squares/?resume_publish=1' },
    });
  };

  function SupabaseSquaresApi(auth) {
    this.auth = auth;
    this.kind = 'supabase';
  }

  SupabaseSquaresApi.prototype._headers = async function (opts) {
    opts = opts || {};
    const headers = {
      apikey: SUPABASE_ANON_KEY,
      'Content-Type': 'application/json',
    };
    const session = await this.auth.getSession();
    headers.Authorization = 'Bearer ' + ((session && session.access_token) || SUPABASE_ANON_KEY);
    if (opts.guestToken) headers['X-Guest-Token'] = opts.guestToken;
    if (opts.etag) headers['If-None-Match'] = opts.etag;
    return headers;
  };

  SupabaseSquaresApi.prototype._request = async function (path, options) {
    options = options || {};
    const headers = await this._headers(options);
    let res;
    try {
      res = await fetch(FN + path, {
        method: options.method || 'GET',
        headers: headers,
        body: options.body ? JSON.stringify(options.body) : undefined,
      });
    } catch (err) {
      const error = new Error('network');
      error.cause = err;
      error.network = true;
      throw error;
    }
    if (res.status === 304) {
      return { status: 304, etag: res.headers.get('ETag'), data: null };
    }
    let data = null;
    const text = await res.text();
    if (text) {
      try { data = JSON.parse(text); } catch (e) { data = { error: text }; }
    }
    return { status: res.status, etag: res.headers.get('ETag'), data: data };
  };

  SupabaseSquaresApi.prototype.getBoard = function (slug, opts) {
    return this._request('/board?slug=' + encodeURIComponent(slug), opts || {});
  };
  SupabaseSquaresApi.prototype.getMyBoards = function () {
    return this._request('/my-boards');
  };
  SupabaseSquaresApi.prototype.createBoard = function (body) {
    return this._request('/boards', { method: 'POST', body: body });
  };
  SupabaseSquaresApi.prototype.claim = function (slug, body) {
    return this._request('/boards/' + encodeURIComponent(slug) + '/claim', { method: 'POST', body: body, guestToken: body.guest_token });
  };
  SupabaseSquaresApi.prototype.unclaim = function (slug, body) {
    return this._request('/boards/' + encodeURIComponent(slug) + '/unclaim', { method: 'POST', body: body, guestToken: body.guest_token });
  };
  SupabaseSquaresApi.prototype.hostCell = function (slug, body) {
    return this._request('/boards/' + encodeURIComponent(slug) + '/host/cell', { method: 'POST', body: body });
  };
  SupabaseSquaresApi.prototype.hostLock = function (slug, body) {
    return this._request('/boards/' + encodeURIComponent(slug) + '/host/lock', { method: 'POST', body: body });
  };
  SupabaseSquaresApi.prototype.hostSettings = function (slug, body) {
    return this._request('/boards/' + encodeURIComponent(slug) + '/host/settings', { method: 'POST', body: body });
  };
  SupabaseSquaresApi.prototype.hostScores = function (slug, body) {
    return this._request('/boards/' + encodeURIComponent(slug) + '/host/scores', { method: 'POST', body: body });
  };
  SupabaseSquaresApi.prototype.hostSyncScore = function (slug) {
    return this._request('/boards/' + encodeURIComponent(slug) + '/host/sync-score', { method: 'POST', body: {} });
  };
  SupabaseSquaresApi.prototype.submitProps = function (slug, body) {
    return this._request('/boards/' + encodeURIComponent(slug) + '/props/submit', { method: 'POST', body: body, guestToken: body.guest_token });
  };
  SupabaseSquaresApi.prototype.updateGuestIdentity = function (slug, body) {
    return this._request('/boards/' + encodeURIComponent(slug) + '/guest-identity', { method: 'POST', body: body, guestToken: body.guest_token });
  };
  SupabaseSquaresApi.prototype.hostPropsLock = function (slug) {
    return this._request('/boards/' + encodeURIComponent(slug) + '/host/props/lock', { method: 'POST', body: {} });
  };
  SupabaseSquaresApi.prototype.hostPropsGrade = function (slug, body) {
    return this._request('/boards/' + encodeURIComponent(slug) + '/host/props/grade', { method: 'POST', body: body });
  };
  SupabaseSquaresApi.prototype.hostPropsSyncOfficial = function (slug) {
    return this._request('/boards/' + encodeURIComponent(slug) + '/host/props/sync-official', { method: 'POST', body: {} });
  };

  async function probeRealApi() {
    try {
      const res = await fetch(FN + '/board?slug=probe-missing-board', {
        headers: { apikey: SUPABASE_ANON_KEY, Authorization: 'Bearer ' + SUPABASE_ANON_KEY },
      });
      if (res.status === 404) {
        const text = await res.text();
        if (/not found|NOT_FOUND|Requested function was not found/i.test(text) && !/invalid_slug|not_found/.test(text)) {
          return false;
        }
        // Function is deployed: missing board is also 404 with JSON error.
        try {
          const json = JSON.parse(text);
          if (json && (json.error === 'not_found' || json.error === 'invalid_slug')) return true;
        } catch (e) { /* fall through */ }
        return false;
      }
      return res.status < 500;
    } catch (e) {
      return false;
    }
  }

  async function createSquaresRuntime() {
    const preview = isPreviewHost();
    const prod = isProdHost();
    const demo = wantsDemo();
    let useMock = false;
    if (prod) useMock = demo;
    else if (demo) useMock = true;
    else if (preview) useMock = !(await probeRealApi());
    else useMock = demo;

    if (useMock) {
      const mock = new root.MockSquaresAdapter();
      return { api: mock, auth: mock, sandbox: true };
    }
    const auth = new SquaresSupabaseAuth();
    return { api: new SupabaseSquaresApi(auth), auth: auth, sandbox: false };
  }

  root.SquaresApiConfig = {
    SUPABASE_URL: SUPABASE_URL,
    isProdHost: isProdHost,
    isPreviewHost: isPreviewHost,
    wantsDemo: wantsDemo,
    createSquaresRuntime: createSquaresRuntime,
    SquaresSupabaseAuth: SquaresSupabaseAuth,
    SupabaseSquaresApi: SupabaseSquaresApi,
  };
})(typeof globalThis !== 'undefined' ? globalThis : this);
