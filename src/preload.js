/* Lightweight Antigravity ASCII themes (Aurora, Black Hole, Radar) + local quota chip. */
(() => {
  'use strict';
  if (typeof window === 'undefined' || window.self !== window.top) return;
  if (window.__agyWpInstalled) return;
  window.__agyWpInstalled = true;

  const KEY = 'agyWallpaper.v1';
  const THEMES = [
    {
      id: 'aurora',
      name: 'Aurora',
      light: false,
      sky: '#061220',
      floor: '#0d2233',
      beam: '#1f6b62',
      chrome: '#0a1724',
      panel: '#0b1826',
      card: '#16283a',
      fg: '#e9f4f2',
      muted: '#a9c4c4',
      border: '#35506a',
      accent: '#7cf2b4',
      ink: '#7cf2b4',
      glyph: '#10202e'
    },
    {
      id: 'blackhole',
      name: 'Black Hole',
      light: false,
      sky: '#04020a',
      floor: '#0a0614',
      beam: '#5a2a4a',
      chrome: '#06040c',
      panel: '#080610',
      card: '#18121e',
      fg: '#fff4e8',
      muted: '#cdb8b0',
      border: '#3e2a3a',
      accent: '#ffc46a',
      ink: '#ffc46a',
      glyph: '#120a12'
    },
    {
      id: 'radar',
      name: 'Radar Scope',
      light: false,
      sky: '#0c0702',
      floor: '#160c03',
      beam: '#6a4612',
      chrome: '#0e0803',
      panel: '#110a04',
      card: '#22160a',
      fg: '#fff2c4',
      muted: '#d4b880',
      border: '#4a3210',
      accent: '#ffc24a',
      ink: '#ffc24a',
      glyph: '#2e1e08'
    }
  ];

  const native =
    typeof electron_1 !== 'undefined'
      ? {
          get: () => electron_1.ipcRenderer.invoke('agy-wallpaper:get'),
          save: (value) => electron_1.ipcRenderer.invoke('agy-wallpaper:save', { [KEY]: value })
        }
      : null;

  const windowAPI = typeof electronNativeAPI !== 'undefined' ? electronNativeAPI : window.electronNative;
  const reduced = matchMedia('(prefers-reduced-motion: reduce)');
  const GLYPHS = ['ascii', 'braille', 'blocks', 'katakana'];
  const SCALES = ['fine', 'normal', 'chunky'];
  const POSITIONS = ['left', 'center', 'right'];

  let prefs = {
    theme: 'aurora',
    intensity: 100,
    paused: reduced.matches,
    reactive: true,
    recolor: true,
    glyphs: 'ascii',
    scale: 'normal',
    quota: true,
    topBarPos: 'center'
  };

  let alive = true;
  let suspended = false;
  let open = false;
  let shell;
  let sheet;
  let canvas;
  let ctx;
  let host;
  let shadow;
  let style;
  let observer;
  let resizeObserver;
  let sceneWidth = 0;
  let sceneHeight = 0;
  let calmBox = null;
  let raf = 0;
  let last = 0;
  let time = 0;
  let layoutTimer = 0;
  let resizeRaf = 0;
  let previewRaf = 0;
  let saveQueue = Promise.resolve();
  let lastPreview = -1;
  let triggerAnchor = null;
  let outerTopBar = null;
  let newChatBtn = null;
  let rightToggleBtn = null;
  let rightToggleWrap = null;
  let newChatScanAt = -1e9;
  let rightToggleScanAt = -1e9;
  let canvasFull = false;
  let needsModeSync = false;
  let originalChrome;
  let originalChromeCaptured = false;
  let agents = 0;
  let energy = 0;
  let pulse = 0;
  let unhookAgents = null;

  const cleanups = [];
  const modeNodes = new Map();
  const taggedTopBars = new Set();
  const taggedTopInners = new Set();
  const taggedWraps = new Set();

  const current = () => THEMES.find((t) => t.id === prefs.theme) || THEMES[0];

  function validate(p) {
    return {
      theme: p?.theme === 'off' || THEMES.some((t) => t.id === p?.theme) ? p.theme : 'aurora',
      intensity: Number.isFinite(p?.intensity) ? Math.min(100, Math.max(15, Math.round(p.intensity))) : 100,
      paused: typeof p?.paused === 'boolean' ? p.paused : reduced.matches,
      reactive: p?.reactive !== false,
      recolor: p?.recolor !== false,
      glyphs: GLYPHS.includes(p?.glyphs) ? p.glyphs : 'ascii',
      scale: SCALES.includes(p?.scale) ? p.scale : 'normal',
      quota: p?.quota !== false,
      topBarPos: POSITIONS.includes(p?.topBarPos) ? p.topBarPos : 'center'
    };
  }

  function hookAgents() {
    const ipc = typeof electron_1 !== 'undefined' ? electron_1.ipcRenderer : null;
    if (!ipc || typeof ipc.invoke !== 'function') return;
    const original = ipc.invoke;
    const wrapped = function (channel, ...args) {
      if (alive && !suspended && channel === 'agent:update-active-count') {
        try {
          onAgents(Number(args[0]));
        } catch {}
      }
      return original.call(this, channel, ...args);
    };
    try {
      ipc.invoke = wrapped;
    } catch {
      return;
    }
    if (ipc.invoke === wrapped) {
      unhookAgents = () => {
        if (ipc.invoke === wrapped) ipc.invoke = original;
      };
    }
  }

  function onAgents(n) {
    if (!Number.isFinite(n) || n < 0) return;
    const previous = agents;
    agents = n;
    if (n < previous && prefs.reactive && !prefs.paused && prefs.theme !== 'off') pulse = 1;
    if (n < previous) {
      clearTimeout(quotaRetryTimer);
      quotaRetryTimer = setTimeout(() => {
        quotaRetryTimer = 0;
        loadQuota();
      }, 3000);
    }
    schedule();
  }
  hookAgents();

  // Local-only quota reader via Antigravity's 127.0.0.1 language server.
  let quota = [];
  let quotaTimer = 0;
  let quotaRetryTimer = 0;
  let quotaSeq = 0;
  let quotaAbort = null;
  let quotaLoading = false;
  let csrf = '';
  let quotaPlan = '';
  let quotaAt = 0;
  let quotaFailed = false;
  let quotaBootTries = 0;
  let lastLow = null;

  function clearQuotaWork() {
    quotaSeq++;
    clearTimeout(quotaRetryTimer);
    quotaRetryTimer = 0;
    quotaAbort?.abort();
    quotaAbort = null;
    quotaLoading = false;
  }

  const hasQuota = (q) => q && (q.resetTime || 'remainingFraction' in q);
  const fraction = (v) => Math.min(1, Math.max(0, Number(v) || 0));

  function quotaSummary(groups) {
    const windows = { weekly: 'Weekly', '5h': '5-hour' };
    return (groups || [])
      .map((g) => {
        const buckets = (g?.buckets || []).filter(hasQuota).map((b) => ({
          label: windows[b.window] || String(b.displayName || 'Limit'),
          left: fraction(b.remainingFraction),
          reset: Date.parse(b.resetTime) || 0
        }));
        return {
          name: String(g?.displayName || 'Models'),
          info: String(g?.description || ''),
          buckets,
          left: Math.min(...buckets.map((b) => b.left))
        };
      })
      .filter((g) => g.buckets.length);
  }

  function quotaGroups(configs) {
    const groups = new Map();
    for (const m of configs || []) {
      const q = m?.quotaInfo;
      if (!hasQuota(q)) continue;
      const name = String(m.label || 'Model').replace(/\s*\((?:low|medium|high)\)$/i, '');
      const left = fraction(q.remainingFraction);
      const g = groups.get(name);
      if (!g || left < g.left) {
        groups.set(name, {
          name,
          info: '',
          left,
          buckets: [{ label: 'Limit', left, reset: Date.parse(q.resetTime) || 0 }]
        });
      }
    }
    return [...groups.values()].sort((a, b) => a.left - b.left || a.name.localeCompare(b.name));
  }

  async function quotaToken(force = false, signal) {
    const prev = force ? csrf : '';
    const clean = (v) => {
      const s = String(v || '').trim();
      return s && s !== '[REDACTED]' ? s : '';
    };
    const find = (s) => clean(String(s || '').match(/"?csrfToken"?\s*:\s*"([^"]+)"/)?.[1]);
    const fromStore = (skip = '') => {
      const out = [];
      try {
        out.push(clean(localStorage.getItem('agy_session_csrf_token')));
      } catch {}
      if (typeof document.cookie === 'string') {
        try {
          const hit = document.cookie.split('; ').find((x) => x.startsWith('csrfToken='));
          if (hit) out.push(clean(hit.slice(10)));
        } catch {}
      }
      return out.find((v) => v && v !== skip) || '';
    };

    if (force) csrf = '';
    if (!csrf && !force) csrf = fromStore() || [...document.scripts].map((s) => find(s.textContent)).find(Boolean) || '';
    if (!csrf) {
      try {
        const r = await fetch('/', { cache: 'no-store', signal });
        if (r.ok) csrf = find(await r.text());
        else if (!force) throw Error('token unavailable');
      } catch (err) {
        if (!force) throw err;
      }
    }
    if (!csrf && force) csrf = fromStore(prev);
    if (!csrf) throw Error('missing csrf token');
    return csrf;
  }

  async function loadQuota() {
    if (!alive || suspended || !prefs.quota || document.hidden || !/^https:\/\/127\.0\.0\.1:\d+$/.test(location.origin)) {
      return;
    }
    const seq = ++quotaSeq;
    quotaAbort?.abort();
    const ctrl = new AbortController();
    quotaAbort = ctrl;
    quotaLoading = true;
    const tmo = setTimeout(() => ctrl.abort(), 8000);
    shadow?.querySelector('.quota-refresh')?.setAttribute('data-busy', '');
    try {
      const rpcOnce = async (force) => {
        const token = await quotaToken(force, ctrl.signal);
        const headers = {
          'Content-Type': 'application/json',
          'Connect-Protocol-Version': '1',
          'x-codeium-csrf-token': token
        };
        let authErr = false;
        const rpc = (name) =>
          fetch('/exa.language_server_pb.LanguageServerService/' + name, {
            method: 'POST',
            cache: 'no-store',
            signal: ctrl.signal,
            headers,
            body: '{}'
          }).then(
            (r) => {
              if (r.status === 401 || r.status === 403) {
                csrf = '';
                authErr = true;
              }
              return r.ok ? r.json() : null;
            },
            () => null
          );
        const [summary, user] = await Promise.all([rpc('RetrieveUserQuotaSummary'), rpc('GetUserStatus')]);
        return { summary, user, authErr };
      };

      let res = await rpcOnce(false);
      if (res.authErr && seq === quotaSeq && alive) res = await rpcOnce(true);
      if (seq !== quotaSeq || !alive) return;

      const status = res.user?.userStatus;
      const groups = quotaSummary(res.summary?.response?.groups);
      const configs = status?.cascadeModelConfigData?.clientModelConfigs;
      if ((!res.summary && !status) || (!groups.length && !Array.isArray(configs))) {
        throw Error('quota unavailable');
      }
      quota = groups.length ? groups : quotaGroups(configs);
      quotaPlan = String(status?.userTier?.name || status?.planStatus?.planInfo?.planName || quotaPlan);
      quotaAt = Date.now();
      quotaFailed = false;
      quotaBootTries = 0;
    } catch {
      if (seq !== quotaSeq || !alive) return;
      if (!quotaAt && quotaBootTries < 3) {
        quotaBootTries++;
        quotaFailed = false;
        clearTimeout(quotaRetryTimer);
        quotaRetryTimer = setTimeout(() => {
          quotaRetryTimer = 0;
          loadQuota();
        }, 1500 * quotaBootTries);
      } else {
        quotaFailed = true;
      }
    } finally {
      clearTimeout(tmo);
      if (seq === quotaSeq) {
        quotaLoading = false;
        if (quotaAbort === ctrl) quotaAbort = null;
        if (alive) showQuota();
      }
    }
  }

  const until = (ms) => {
    const m = Math.max(0, Math.round((ms - Date.now()) / 60000));
    const d = Math.floor(m / 1440);
    const h = Math.floor((m % 1440) / 60);
    return d ? `${d}d ${h}h` : h ? `${h}h ${m % 60}m` : `${m}m`;
  };
  const clock = (ms) => new Date(ms).toLocaleString([], { weekday: 'short', hour: 'numeric', minute: '2-digit' });
  const health = (f) => (f < 0.2 ? 'low' : f < 0.5 ? 'warn' : 'ok');

  function showQuota() {
    if (!shadow) return;
    const chip = shadow.querySelector('.quota');
    const list = shadow.querySelector('.quota-list');
    const low = quota.reduce((a, g) => (!a || g.left < a.left ? g : a), null);
    const restoreFocus = shadow.activeElement?.classList?.contains('quota-refresh');
    chip.hidden = !prefs.quota || (!low && !quotaFailed);
    if (chip.hidden) {
      quotaList(false);
      positionControls();
      return;
    }
    const pct = (g) => `${Math.round(g.left * 100)}%`;
    const meter = (cls, g) => {
      const e = make('span', { class: cls, 'data-health': health(g.left), 'aria-hidden': 'true' });
      e.style.setProperty('--p', `${g.left * 100}%`);
      return e;
    };
    const short = (g) => g.name.replace(/\s+models?$/i, '').replace(/\s+and\s+/i, '/');

    if (low) {
      chip.replaceChildren(
        ...quota.map((g) => {
          const e = make('span', { class: 'quota-item', 'data-health': health(g.left) });
          e.append(meter('quota-ring', g), make('span', { class: 'quota-short' }, short(g)), make('span', {}, pct(g)));
          return e;
        })
      );
      chip.toggleAttribute('data-stale', quotaFailed);
      chip.title = `Model quota${quotaFailed ? ' · offline' : ''}`;
      chip.setAttribute('aria-label', 'Model quota: ' + quota.map((g) => `${g.name} ${pct(g)}`).join(', '));
      if (low.left < 0.2 && lastLow !== null && lastLow >= 0.2 && !reduced.matches) {
        chip.animate([{ transform: 'scale(1)' }, { transform: 'scale(1.15)' }, { transform: 'scale(1)' }], {
          duration: 500,
          iterations: 3
        });
      }
      lastLow = low.left;
    } else {
      chip.replaceChildren(make('span', {}, 'Quota offline'));
      chip.setAttribute('data-stale', '');
      chip.title = 'Model quota offline (click to retry)';
      chip.setAttribute('aria-label', 'Model quota offline');
    }

    const head = make('div', { class: 'quota-head' });
    const refresh = make('button', {
      class: 'tool quota-refresh',
      type: 'button',
      'aria-label': 'Refresh model quota',
      title: 'Refresh'
    }, '↻');
    if (quotaLoading) refresh.setAttribute('data-busy', '');
    const statusText = quotaFailed ? 'Offline' + (quotaAt ? ` · ${clock(quotaAt)}` : '') : `Updated ${clock(quotaAt)}`;
    head.append(
      make('strong', {}, 'Model quota'),
      make('span', { class: 'kind' }, quotaPlan),
      make('span', { class: 'spacer' }),
      make('span', { class: 'kind' }, statusText),
      refresh
    );
    refresh.onclick = loadQuota;

    if (quota.length) {
      list.replaceChildren(
        head,
        ...quota.flatMap((g) => [
          make('div', g.info ? { class: 'quota-group', title: g.info } : { class: 'quota-group' }, g.name),
          ...g.buckets.map((b) => {
            const row = make('div', { class: 'quota-row' });
            const bar = make('span', { class: 'quota-bar' });
            bar.append(meter('quota-fill', b));
            row.append(
              make('span', { class: 'quota-name' }, b.label),
              bar,
              make('span', { class: 'value', 'data-health': health(b.left) }, pct(b)),
              make(
                'span',
                b.reset ? { class: 'kind', title: `Resets ${clock(b.reset)}` } : { class: 'kind' },
                b.left >= 1 ? 'full' : b.reset ? `resets in ${until(b.reset)}` : ''
              )
            );
            return row;
          })
        ])
      );
    } else {
      list.replaceChildren(head, make('div', { class: 'quota-empty kind' }, 'Could not reach language server. Click ↻ to retry.'));
    }

    if (restoreFocus && !list.hidden) refresh.focus({ preventScroll: true });
    positionControls();
  }

  function quotaList(value) {
    const list = shadow?.querySelector('.quota-list');
    if (!list) return;
    if (value && open) toggle(false, false);
    list.hidden = !value;
    shadow.querySelector('.quota').setAttribute('aria-expanded', String(value));
    if (value) positionControls();
  }

  const make = (tag, attrs = {}, text = '') => {
    const e = document.createElement(tag);
    for (const [k, v] of Object.entries(attrs)) e.setAttribute(k, v);
    if (text) e.textContent = text;
    return e;
  };

  function listen(e, name, fn, options) {
    e.addEventListener(name, fn, options);
    cleanups.push(() => e.removeEventListener(name, fn, options));
  }

  function save() {
    const value = JSON.stringify(prefs);
    const err = shadow?.querySelector('.save-error');
    const tr = shadow?.querySelector('.trigger');
    saveQueue = saveQueue
      .catch(() => {})
      .then(() => (native ? native.save(value) : localStorage.setItem(KEY, value)))
      .then(() => {
        if (err) {
          err.hidden = true;
          err.textContent = '';
        }
        if (tr) {
          tr.removeAttribute('data-save-error');
          tr.title = triggerTitle;
        }
      })
      .catch(() => {
        const msg = 'Could not save this theme. Please try again.';
        if (err) {
          err.textContent = msg;
          err.hidden = false;
        }
        if (tr) {
          tr.setAttribute('data-save-error', '');
          tr.title = msg;
        }
      });
  }

  const paletteIcon =
    '<svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="1.6" aria-hidden="true"><rect x="3" y="4" width="18" height="16" rx="3"/><path d="m3 16 5-5 4 4 3-3 6 6"/><circle cx="16" cy="9" r="1.5"/></svg>';
  const closeIcon =
    '<svg viewBox="0 0 16 16" width="14" height="14" fill="none" stroke="currentColor" stroke-width="1.6" aria-hidden="true"><path d="m4 4 8 8M12 4l-8 8"/></svg>';

  const isMac =
    typeof navigator !== 'undefined' &&
    (/(Mac|iPhone|iPad|iPod)/i.test(navigator.platform || '') || /Mac/i.test(navigator.userAgent || ''));
  const isWin =
    typeof navigator !== 'undefined' &&
    !isMac &&
    (/Win/i.test(navigator.platform || '') || /Windows/i.test(navigator.userAgent || ''));
  const triggerTitle = `Themes · ${isMac ? '⌥⌘W' : 'Ctrl+Alt+W'}`;

  function build() {
    host = make('div', { id: 'agy-wallpaper-controls' });
    if (isMac) host.setAttribute('data-platform', 'darwin');
    host.style.visibility = 'hidden';
    document.body.append(host);
    shadow = host.attachShadow({ mode: 'open' });

    const css = make('style');
    css.textContent = `
      :host{all:initial;position:fixed;top:0;left:0;width:0;height:0;z-index:2147483000;pointer-events:none;font-family:var(--aw-font,system-ui,-apple-system,Segoe UI,sans-serif);color:var(--aw-fg,#e9f4f2);--aw-panel:#0b1826;--aw-card:#16283a;--aw-fg:#e9f4f2;--aw-muted:#a9c4c4;--aw-border:#35506a;--aw-accent:#7cf2b4}
      *{box-sizing:border-box}button,input,select{font:inherit}button{cursor:pointer}button:focus-visible,input:focus-visible,select:focus-visible{outline:2px solid var(--aw-accent);outline-offset:2px}button:disabled{opacity:.45;cursor:default}[hidden]{display:none!important}
      .trigger{position:fixed;top:6px;pointer-events:auto;-webkit-app-region:no-drag;display:inline-flex;align-items:center;gap:6px;height:25px;padding:0 10px;border:1px solid color-mix(in srgb,var(--aw-border) 50%,transparent);border-radius:6px;color:var(--aw-fg);background:color-mix(in srgb,var(--aw-panel) 55%,transparent);font-size:11px;white-space:nowrap}
      .trigger svg{flex:none;display:block}
      .trigger:hover,.trigger[aria-expanded=true]{background:color-mix(in srgb,var(--aw-fg) 12%,transparent);border-color:color-mix(in srgb,var(--aw-accent) 45%,var(--aw-border))}
      .trigger[data-save-error]{color:color-mix(in srgb,#ff5f5f 85%,var(--aw-fg))}
      [data-health=ok]{--c:var(--aw-accent)}[data-health=warn]{--c:color-mix(in srgb,#f0a83a 80%,var(--aw-fg))}[data-health=low]{--c:color-mix(in srgb,#ff5f5f 85%,var(--aw-fg))}
      .quota{position:fixed;top:6px;max-width:min(340px,calc(100vw - 260px));overflow:hidden;pointer-events:auto;-webkit-app-region:no-drag;display:inline-flex;align-items:center;gap:10px;height:25px;padding:0 9px;border:1px solid color-mix(in srgb,var(--aw-border) 50%,transparent);border-radius:6px;color:var(--aw-fg);background:color-mix(in srgb,var(--aw-panel) 55%,transparent);font-size:11px;font-variant-numeric:tabular-nums;white-space:nowrap}
      .quota:hover,.quota[aria-expanded=true]{background:color-mix(in srgb,var(--aw-fg) 12%,transparent);border-color:color-mix(in srgb,var(--aw-accent) 45%,var(--aw-border))}
      .quota[data-stale]{opacity:.55}
      .quota-item{display:flex;align-items:center;gap:5px}.quota-item[data-health=low]{color:var(--c)}.quota-short{color:var(--aw-muted)}
      @media(max-width:1000px){.quota-short{display:none}.quota{gap:8px}}
      .quota-ring{width:13px;height:13px;border-radius:50%;background:conic-gradient(var(--c) var(--p),color-mix(in srgb,var(--aw-fg) 20%,transparent) 0);-webkit-mask:radial-gradient(circle,transparent 3.5px,#000 4px);mask:radial-gradient(circle,transparent 3.5px,#000 4px)}
      .quota-list{position:fixed;pointer-events:auto;-webkit-app-region:no-drag;display:grid;grid-template-columns:auto 96px auto auto;gap:7px 12px;align-items:center;min-width:300px;max-width:calc(100vw - 16px);overflow-x:auto;padding:10px 12px 12px;border:1px solid var(--aw-border);border-radius:8px;background:var(--aw-panel);color:var(--aw-fg);box-shadow:0 8px 28px #00000040;font-size:11px;white-space:nowrap}
      .quota-head{grid-column:1/-1;display:flex;align-items:center;gap:8px;margin-bottom:3px;font-size:12px}.quota-head strong{font-weight:600}.quota-refresh{font-size:13px}.quota-refresh[data-busy]{opacity:.5}
      .quota-group{grid-column:1/-1;margin-top:4px;font-weight:600}.quota-row .quota-name{padding-left:10px;color:var(--aw-muted)}.quota-empty{grid-column:1/-1;color:var(--aw-muted);padding:4px 0}
      .quota-row{display:contents}.quota-row .value{text-align:right;font-variant-numeric:tabular-nums}.quota-row .value[data-health=low]{color:var(--c)}
      .quota-bar{height:6px;border-radius:3px;background:color-mix(in srgb,var(--aw-fg) 14%,transparent);overflow:hidden}.quota-fill{display:block;height:100%;width:var(--p);border-radius:inherit;background:var(--c)}
      .panel{position:fixed;top:44px;right:8px;width:min(300px,calc(100vw - 16px));max-height:calc(100vh - 56px);overflow-y:auto;display:flex;flex-direction:column;gap:10px;pointer-events:auto;-webkit-app-region:no-drag;padding:12px;border:1px solid var(--aw-border);border-radius:10px;background:color-mix(in srgb,var(--aw-panel) 94%,transparent);backdrop-filter:blur(18px);color:var(--aw-fg);box-shadow:0 12px 40px #00000040}
      .panel[data-dock="left"]{right:auto;left:8px}
      .panel:not([hidden]){animation:aw-in .16s ease-out}@keyframes aw-in{from{opacity:0;transform:translateY(-6px)}}
      .header{display:flex;align-items:center;gap:8px;height:24px;font-size:13px;white-space:nowrap}.header strong{font-weight:600}
      .now{display:flex;align-items:baseline;gap:8px;min-height:16px;font-size:12px;white-space:nowrap}.kind{color:var(--aw-muted);font-size:11px}.spacer{flex:1}
      .tools{display:flex;gap:2px}.tool{display:flex;align-items:center;justify-content:center;height:22px;padding:0 7px;border:0;border-radius:4px;color:var(--aw-muted);background:none;font-size:11px}.tool:hover{color:var(--aw-fg);background:color-mix(in srgb,var(--aw-fg) 8%,transparent)}.tool[aria-pressed=true]{color:var(--aw-fg)}
      .choices{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:10px 8px;padding:2px}
      .choice{display:flex;flex-direction:column;gap:5px;padding:0;border:0;border-radius:6px;background:none;color:var(--aw-fg);text-align:left;min-width:0}
      .preview{display:block;width:100%;aspect-ratio:8/5;height:auto;border-radius:6px;opacity:.85;transition:opacity .12s,transform .12s}
      .choice:hover .preview,.choice:focus-visible .preview,.choice[aria-pressed=true] .preview{opacity:1}
      .choice:hover .preview{transform:translateY(-1px)}
      .choice[aria-pressed=true] .preview{box-shadow:0 0 0 2px var(--aw-panel),0 0 0 4px var(--aw-accent)}
      .name{font-size:11px;line-height:1.2;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
      .settings{display:grid;grid-template-columns:1fr 1fr;gap:8px 10px;padding-top:10px;border-top:1px solid color-mix(in srgb,var(--aw-border) 60%,transparent);font-size:11px;color:var(--aw-muted)}
      .settings .full{grid-column:1/-1;display:flex;align-items:center;gap:8px}
      .settings label{display:flex;align-items:center;gap:6px;white-space:nowrap}
      .settings input[type=range]{flex:1;accent-color:var(--aw-accent)}
      .settings input[type=checkbox]{margin:0;accent-color:var(--aw-accent)}
      .settings select{height:22px;padding:0 6px;border:1px solid var(--aw-border);border-radius:4px;background:var(--aw-card);color:var(--aw-fg);cursor:pointer}
      .value{font-variant-numeric:tabular-nums;min-width:30px;text-align:right;color:var(--aw-fg)}
      .save-error{padding:6px 8px;border:1px solid color-mix(in srgb,#ff5f5f 55%,transparent);border-radius:6px;background:color-mix(in srgb,#ff5f5f 14%,transparent);color:var(--aw-fg);font-size:11px}
      .status{position:absolute;width:1px;height:1px;overflow:hidden;clip-path:inset(50%)}
      @media(max-width:650px){.trigger span{display:none}}
      @media(prefers-reduced-motion:reduce){.preview{transition:none}.panel:not([hidden]){animation:none}}
    `;
    shadow.append(css);

    const trigger = make('button', {
      class: 'trigger',
      type: 'button',
      'aria-label': 'Choose theme',
      'aria-expanded': 'false',
      'aria-controls': 'agy-wp-picker',
      title: triggerTitle
    });
    trigger.innerHTML = `${paletteIcon}<span>Themes</span>`;

    const panel = make('aside', {
      class: 'panel',
      id: 'agy-wp-picker',
      'aria-label': 'ASCII wallpaper themes',
      hidden: ''
    });

    const header = make('div', { class: 'header' });
    header.append(make('strong', {}, 'Themes'), make('span', { class: 'spacer' }));

    const tools = make('div', { class: 'tools' });
    const pause = make('button', { class: 'tool pause', type: 'button', 'aria-pressed': 'false' }, 'Pause');
    const settings = make('button', {
      class: 'tool settings-toggle',
      type: 'button',
      'aria-expanded': 'false',
      'aria-controls': 'agy-wp-settings'
    }, 'Adjust');
    const off = make('button', { class: 'tool reset', type: 'button', title: 'Restore stock appearance' }, 'Off');
    const close = make('button', { class: 'tool close', type: 'button', 'aria-label': 'Close theme picker' });
    close.innerHTML = closeIcon;
    tools.append(pause, settings, off, close);
    header.append(tools);

    const now = make('div', { class: 'now' });
    now.append(make('span', { class: 'current' }), make('span', { class: 'kind' }));

    const choices = make('div', { class: 'choices', 'aria-label': 'Themes' });
    for (const t of THEMES) {
      const b = make('button', {
        class: 'choice',
        type: 'button',
        'data-theme': t.id,
        'aria-pressed': 'false',
        'aria-label': t.name
      });
      const preview = make('canvas', { class: 'preview', width: '160', height: '100', 'aria-hidden': 'true' });
      const name = make('span', { class: 'name', 'aria-hidden': 'true' }, t.name);
      b.append(preview, name);
      listen(b, 'click', () => select(t.id));
      listen(b, 'pointerenter', () => label(t));
      listen(b, 'focus', () => label(t));
      choices.append(b);
    }
    listen(choices, 'pointerleave', () => label());
    listen(choices, 'focusout', (e) => {
      if (!choices.contains(e.relatedTarget)) label();
    });

    const adjust = make('div', { class: 'settings', id: 'agy-wp-settings', hidden: '' });
    const intensityRow = make('div', { class: 'full' });
    const range = make('input', { type: 'range', min: '15', max: '100', step: '1', 'aria-label': 'Wallpaper intensity' });
    intensityRow.append(make('span', {}, 'Intensity'), range, make('span', { class: 'value' }));

    const glyphLabel = make('label', {}, 'Glyphs');
    const glyphSelect = make('select', { class: 'glyphs', 'aria-label': 'Character style' });
    for (const [id, name] of [['ascii', 'ASCII'], ['braille', 'Braille'], ['blocks', 'Blocks'], ['katakana', 'Katakana']]) {
      glyphSelect.append(make('option', { value: id }, name));
    }
    glyphLabel.append(glyphSelect);

    const scaleLabel = make('label', {}, 'Grid');
    const scaleSelect = make('select', { class: 'scale', 'aria-label': 'Grid density' });
    for (const [id, name] of [['fine', 'Fine'], ['normal', 'Normal'], ['chunky', 'Chunky']]) {
      scaleSelect.append(make('option', { value: id }, name));
    }
    scaleLabel.append(scaleSelect);

    const posLabel = make('label', { class: 'full' }, 'Top bar position');
    const posSelect = make('select', { class: 'topbar-pos', 'aria-label': 'Top bar position' });
    for (const [id, name] of [['center', 'Center'], ['left', 'Left'], ['right', 'Right (spaced)']]) {
      posSelect.append(make('option', { value: id }, name));
    }
    posLabel.append(make('span', { class: 'spacer' }), posSelect);

    const recolor = make('label', {}, 'Theme app');
    const recolorBox = make('input', { type: 'checkbox', class: 'recolor' });
    recolor.prepend(recolorBox);

    const reactive = make('label', {}, 'React to agents');
    const reactiveBox = make('input', { type: 'checkbox', class: 'reactive' });
    reactive.prepend(reactiveBox);

    const quotaPref = make('label', {}, 'Show quota');
    const quotaBox = make('input', { type: 'checkbox', class: 'quota-pref' });
    quotaPref.prepend(quotaBox);

    adjust.append(intensityRow, glyphLabel, scaleLabel, posLabel, recolor, reactive, quotaPref);

    panel.append(header, now, choices, adjust, make('div', { class: 'save-error', role: 'alert', hidden: '' }), make('div', { class: 'status', 'aria-live': 'polite' }));

    const quotaChip = make('button', {
      class: 'quota',
      type: 'button',
      'aria-expanded': 'false',
      'aria-controls': 'agy-wp-quota-list',
      hidden: ''
    });
    const quotaPanel = make('section', {
      class: 'quota-list',
      id: 'agy-wp-quota-list',
      'aria-label': 'Model quota',
      hidden: ''
    });

    shadow.append(trigger, panel, quotaChip, quotaPanel);

    listen(quotaChip, 'click', () => {
      quotaList(quotaPanel.hidden);
      if (!quotaPanel.hidden) loadQuota();
    });
    listen(quotaBox, 'change', () => {
      prefs.quota = quotaBox.checked;
      showQuota();
      loadQuota();
      save();
    });
    listen(posSelect, 'change', () => {
      prefs.topBarPos = posSelect.value;
      positionControls();
      save();
    });
    listen(trigger, 'click', () => toggle(!open));
    listen(close, 'click', () => toggle(false));
    listen(off, 'click', () => select('off'));
    listen(pause, 'click', () => {
      prefs.paused = !prefs.paused;
      apply();
      save();
    });
    listen(settings, 'click', () => {
      adjust.hidden = !adjust.hidden;
      settings.setAttribute('aria-expanded', String(!adjust.hidden));
      syncLayout();
    });
    listen(range, 'input', () => {
      prefs.intensity = Number(range.value);
      shadow.querySelector('.value').textContent = `${prefs.intensity}%`;
      render();
    });
    listen(range, 'change', save);
    listen(glyphSelect, 'change', () => {
      prefs.glyphs = glyphSelect.value;
      render();
      previews(true);
      save();
    });
    listen(scaleSelect, 'change', () => {
      prefs.scale = scaleSelect.value;
      render();
      save();
    });
    listen(recolorBox, 'change', () => {
      prefs.recolor = recolorBox.checked;
      apply();
      save();
    });
    listen(reactiveBox, 'change', () => {
      prefs.reactive = reactiveBox.checked;
      if (!prefs.reactive) pulse = 0;
      save();
    });

    listen(document, 'pointerdown', (e) => {
      if (e.composedPath().includes(host)) return;
      if (open) toggle(false, false);
      quotaList(false);
    });

    listen(
      document,
      'keydown',
      (e) => {
        if ((e.ctrlKey || e.metaKey) && e.altKey && e.code === 'KeyW') {
          e.preventDefault();
          e.stopPropagation();
          toggle(!open);
        }
        if (e.key === 'Escape' && !quotaPanel.hidden) {
          e.preventDefault();
          quotaList(false);
          quotaChip.focus();
        } else if (e.key === 'Escape' && open) {
          e.preventDefault();
          e.stopPropagation();
          toggle(false);
        }
        const editor = e.target?.closest?.('[contenteditable=true],[contenteditable=""],textarea');
        if (e.key === 'Enter' && !e.shiftKey && editor) {
          const text = (editor.value ?? editor.textContent ?? '').replace(/[\u200B-\u200D\u2060\uFEFF]/g, '').trim();
          const match = text.match(/^\/themes?(?:\s+(.+))?$/i);
          if (match) {
            e.preventDefault();
            e.stopImmediatePropagation();
            if (editor.matches('textarea')) {
              const setter = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value').set;
              setter.call(editor, '');
              editor.dispatchEvent(new Event('input', { bubbles: true }));
            } else {
              const rangeSel = document.createRange?.();
              const sel = getSelection?.();
              if (rangeSel && sel) {
                rangeSel.selectNodeContents(editor);
                sel.removeAllRanges();
                sel.addRange(rangeSel);
              }
              document.execCommand?.('delete');
            }
            const arg = match[1]?.trim().toLowerCase();
            if (!arg) toggle(true);
            else if (['off', 'reset', 'stock', 'default'].includes(arg)) select('off');
            else {
              const found = THEMES.find(
                (t) => t.id === arg || t.name.toLowerCase() === arg || t.name.toLowerCase().includes(arg)
              );
              if (found) select(found.id);
              else toggle(true);
            }
          }
        }
      },
      true
    );
  }

  function toggle(value, focus = true) {
    open = value;
    if (open) quotaList(false);
    shadow.querySelector('.panel').hidden = !open;
    shadow.querySelector('.trigger').setAttribute('aria-expanded', String(open));
    syncLayout();
    if (open) {
      const active = shadow.querySelector(`[data-theme="${prefs.theme === 'off' ? 'aurora' : prefs.theme}"]`);
      active?.focus({ preventScroll: true });
      previews(true);
    } else {
      stopPreviews();
      if (focus) shadow.querySelector('.trigger').focus();
    }
  }

  function select(id) {
    prefs.theme = id;
    apply();
    save();
  }

  function label(t = prefs.theme === 'off' ? null : current()) {
    shadow.querySelector('.current').textContent = t ? t.name : 'Original';
    shadow.querySelector('.kind').textContent = t ? 'Dark' : 'Antigravity';
  }

  function syncTagSet(set, next, attr) {
    for (const e of [...set]) {
      if (!e?.isConnected || !next.has(e)) {
        e?.removeAttribute?.(attr);
        set.delete(e);
      }
    }
    for (const e of next) {
      if (e?.isConnected && !set.has(e)) {
        e.setAttribute(attr, '');
        set.add(e);
      }
    }
  }

  function clearChromeTags() {
    for (const e of taggedTopBars) {
      e?.removeAttribute?.('data-aw-topbar');
      e?.removeAttribute?.('data-aw-fixed');
    }
    for (const e of taggedTopInners) e?.removeAttribute?.('data-aw-topbar-inner');
    for (const e of taggedWraps) e?.removeAttribute?.('data-aw-shell-wrap');
    newChatBtn?.removeAttribute?.('data-aw-new-chat');
    newChatBtn = null;
    rightToggleBtn?.removeAttribute?.('data-aw-right-toggle');
    rightToggleBtn = null;
    rightToggleWrap?.removeAttribute?.('data-aw-right-toggle-wrap');
    rightToggleWrap = null;
    taggedTopBars.clear();
    taggedTopInners.clear();
    taggedWraps.clear();
  }

  const tagOnce = (el, attr) => {
    if (el && !el.hasAttribute?.(attr)) el.setAttribute(attr, '');
  };

  function syncRightToggleBtn() {
    if (prefs.theme === 'off') {
      rightToggleBtn?.removeAttribute?.('data-aw-right-toggle');
      rightToggleBtn = null;
      rightToggleWrap?.removeAttribute?.('data-aw-right-toggle-wrap');
      rightToggleWrap = null;
      return;
    }
    if (rightToggleBtn?.isConnected) {
      tagOnce(rightToggleBtn, 'data-aw-right-toggle');
      if (rightToggleWrap?.isConnected) tagOnce(rightToggleWrap, 'data-aw-right-toggle-wrap');
      return;
    }
    const now = performance.now();
    if (now - rightToggleScanAt < 1500) return;
    rightToggleScanAt = now;
    rightToggleWrap?.removeAttribute?.('data-aw-right-toggle-wrap');
    rightToggleBtn = null;
    rightToggleWrap = null;
    const vw = window.innerWidth || 1200;
    let hit = null;
    if (typeof document.elementsFromPoint === 'function') {
      for (let y = 24; y <= 72 && !hit; y += 8) {
        for (const el of document.elementsFromPoint(vw - 18, y) || []) {
          if (el.closest?.('#agy-wallpaper-controls')) continue;
          const b = el.closest?.('button, [role="button"]');
          if (!b || b === triggerAnchor || b === newChatBtn) continue;
          const r = b.getBoundingClientRect();
          if (r.width >= 16 && r.width <= 52 && r.height >= 16 && r.height <= 52 && r.top >= 20) {
            hit = b;
            break;
          }
        }
      }
    }
    if (!hit) return;
    rightToggleBtn = hit;
    tagOnce(hit, 'data-aw-right-toggle');
    const p = hit.parentElement;
    const pr = p?.getBoundingClientRect?.();
    if (p && pr && pr.width <= 110 && pr.height <= 60 && pr.right >= vw - 20) {
      rightToggleWrap = p;
      tagOnce(p, 'data-aw-right-toggle-wrap');
    }
  }

  function syncNewChatBtn() {
    if (prefs.theme === 'off') {
      newChatBtn?.removeAttribute?.('data-aw-new-chat');
      newChatBtn = null;
      return;
    }
    if (newChatBtn?.isConnected) {
      tagOnce(newChatBtn, 'data-aw-new-chat');
      return;
    }
    const now = performance.now();
    if (now - newChatScanAt < 1500) return;
    newChatScanAt = now;
    newChatBtn = null;
    const root =
      document.querySelector('[aria-label="Sidebar"], nav.bg-sidebar') ||
      document.querySelector('.agy-inset-shell')?.firstElementChild ||
      shell;
    if (!root) return;
    for (const el of root.querySelectorAll('button, a, [role="button"]')) {
      const txt = el.textContent || '';
      if (txt.length >= 60 || !/New\s+Conversation/i.test(txt)) continue;
      const r = el.getBoundingClientRect?.();
      if (r && r.left > 360) continue;
      newChatBtn = el;
      tagOnce(el, 'data-aw-new-chat');
      return;
    }
  }

  function syncTopBar(target, bounds) {
    if (!target || !target.isConnected) {
      clearChromeTags();
      outerTopBar = null;
      return null;
    }
    const vw = window.innerWidth || bounds.width || 1200;
    const nextWraps = new Set();
    const nextBars = new Set();
    const nextInners = new Set();

    for (let p = target.parentNode; p && p.nodeType === 1 && p !== document.body && p !== document.documentElement; p = p.parentNode) {
      nextWraps.add(p);
    }
    const isBar = (r) =>
      r.height >= 16 &&
      r.height <= 64 &&
      r.top >= -1 &&
      r.top <= 8 &&
      r.left <= 8 &&
      r.width >= vw * 0.5 &&
      (bounds.height <= 0 || r.height < bounds.height * 0.25);
    const skip = (el) =>
      !el ||
      el === target ||
      el.contains?.(target) ||
      el === canvas ||
      el.id === 'agy-wallpaper-controls' ||
      el.id === 'agy-ascii-scene' ||
      /^(CANVAS|STYLE|SCRIPT)$/.test(el.tagName || '');

    for (const p of [...nextWraps, document.body].filter(Boolean)) {
      for (const c of p.children || []) {
        if (skip(c)) continue;
        if (isBar(c.getBoundingClientRect())) nextBars.add(c);
      }
    }
    for (const c of target.children || []) {
      if (
        c === canvas ||
        c.id === 'agy-ascii-scene' ||
        c.classList?.contains('agy-inset-shell') ||
        c.classList?.contains('agy-sheet') ||
        c.tagName === 'NAV'
      ) {
        continue;
      }
      if (isBar(c.getBoundingClientRect())) nextBars.add(c);
    }

    outerTopBar = [...nextBars].find((b) => !target.contains?.(b)) || null;
    if (prefs.theme === 'off') {
      clearChromeTags();
      return outerTopBar;
    }

    for (const bar of nextBars) {
      const br = bar.getBoundingClientRect();
      const pos = getComputedStyle(bar)?.position || '';
      if (pos === 'fixed' || pos === 'sticky') bar.setAttribute('data-aw-fixed', '');
      else bar.removeAttribute('data-aw-fixed');
      const scan = (node, depth) => {
        if (depth > 3) return;
        for (const w of node.children || []) {
          const tag = w.tagName || '';
          if (/^(BUTTON|A|INPUT|SELECT|TEXTAREA|SVG)$/.test(tag)) continue;
          const role = w.getAttribute?.('role');
          if (role === 'button' || role === 'menuitem' || role === 'menu') continue;
          const wr = w.getBoundingClientRect();
          if (
            wr.height >= br.height * 0.7 &&
            (wr.width >= br.width * 0.5 || (wr.left <= 8 && wr.width >= 180) || (wr.right >= br.right - 12 && wr.width >= 40))
          ) {
            nextInners.add(w);
          }
          scan(w, depth + 1);
        }
      };
      scan(bar, 1);
    }

    syncTagSet(taggedWraps, nextWraps, 'data-aw-shell-wrap');
    syncTagSet(taggedTopBars, nextBars, 'data-aw-topbar');
    syncTagSet(taggedTopInners, nextInners, 'data-aw-topbar-inner');
    return outerTopBar;
  }

  function findRightClusterEdge(topBarRect, vw) {
    let minLeft = isMac ? vw - 180 : vw - 160;
    const roots = [outerTopBar, document.querySelector('.agy-shell > .shrink-0')].filter(Boolean);
    for (const root of roots) {
      for (const el of root.querySelectorAll('button, a, [role="button"]')) {
        const r = el.getBoundingClientRect();
        if (r.width < 8 || r.height < 8 || r.top > topBarRect.bottom + 4) continue;
        if (r.left >= vw * 0.45 && r.left < minLeft) {
          minLeft = r.left;
        }
      }
    }
    // Check Open IDE anchor specifically so any adjacent badge/button is cleared.
    if (triggerAnchor?.isConnected) {
      const ar = triggerAnchor.getBoundingClientRect();
      if (ar.width > 10 && ar.left < minLeft) minLeft = ar.left;
    }
    return minLeft;
  }

  function findLeftClusterEdge(topBarRect, vw) {
    let maxRight = isMac ? 78 : 48;
    const roots = [outerTopBar, document.querySelector('.agy-shell > .shrink-0')].filter(Boolean);
    for (const root of roots) {
      for (const el of root.querySelectorAll('button, a, [role="button"]')) {
        const r = el.getBoundingClientRect();
        if (r.width < 8 || r.height < 8 || r.top > topBarRect.bottom + 4) continue;
        if (r.right <= vw * 0.42 && r.right > maxRight) {
          maxRight = r.right;
        }
      }
    }
    return maxRight;
  }

  function positionControls() {
    if (!shadow) return;
    const trigger = shadow.querySelector('.trigger');
    const chip = shadow.querySelector('.quota');
    const list = shadow.querySelector('.quota-list');
    const panel = shadow.querySelector('.panel');
    if (!trigger) return;

    const vw = window.innerWidth || 1200;
    const topBar = outerTopBar || document.querySelector('.agy-shell > .shrink-0');
    const topRect = topBar?.getBoundingClientRect?.();
    const validTop = topRect && topRect.height >= 20 && topRect.height <= 64;
    const barTop = validTop ? topRect.top : 0;
    const barHeight = validTop ? topRect.height : 36;
    const targetTop = Math.max(2, Math.round(barTop + (barHeight - 25) / 2));

    if (!triggerAnchor?.isConnected) {
      for (const root of [outerTopBar, document.querySelector('.agy-shell > .shrink-0'), document].filter(Boolean)) {
        const hit = [...root.querySelectorAll('button, a, [role="button"]')].find((el) => {
          const txt = el.textContent || '';
          if (!/Open\s+IDE/i.test(txt) || txt.trim().length >= 30) return false;
          const er = el.getBoundingClientRect();
          return er.top >= 0 && er.top < 60 && er.left > 50 && er.width > 10 && er.height > 10;
        });
        if (hit) {
          triggerAnchor = hit;
          break;
        }
      }
    }

    trigger.style.top = `${targetTop}px`;
    if (chip) chip.style.top = `${targetTop}px`;

    const trigW = trigger.getBoundingClientRect().width || 76;
    const chipVisible = chip && !chip.hidden;
    const chipW = chipVisible ? chip.getBoundingClientRect().width || 96 : 0;
    const gap = 10;
    const totalW = trigW + (chipVisible ? gap + chipW : 0);

    const safeTopRect = validTop ? topRect : { top: 0, bottom: 38 };
    const leftEdge = findLeftClusterEdge(safeTopRect, vw) + 12;
    const rightEdge = findRightClusterEdge(safeTopRect, vw) - 12;

    let groupLeft;
    if (prefs.topBarPos === 'left') {
      groupLeft = leftEdge;
    } else if (prefs.topBarPos === 'right') {
      groupLeft = rightEdge - totalW;
    } else {
      // Center within available window width, clamped strictly between left and right clusters.
      const centered = Math.round((vw - totalW) / 2);
      groupLeft = Math.max(leftEdge, Math.min(centered, rightEdge - totalW));
    }
    groupLeft = Math.max(8, Math.min(groupLeft, vw - totalW - 8));

    trigger.style.right = 'auto';
    if (chipVisible) {
      chip.style.right = 'auto';
      if (prefs.topBarPos === 'left') {
        trigger.style.left = `${Math.round(groupLeft)}px`;
        chip.style.left = `${Math.round(groupLeft + trigW + gap)}px`;
      } else {
        chip.style.left = `${Math.round(groupLeft)}px`;
        trigger.style.left = `${Math.round(groupLeft + chipW + gap)}px`;
      }
    } else {
      trigger.style.left = `${Math.round(groupLeft)}px`;
    }

    if (panel) {
      panel.dataset.dock = prefs.topBarPos === 'left' ? 'left' : 'right';
    }

    if (chipVisible && list) {
      const c = chip.getBoundingClientRect();
      const listW = Math.max(list.getBoundingClientRect?.().width || 0, 300);
      list.style.top = `${Math.round(c.bottom + 6)}px`;
      list.style.right = 'auto';
      const clampedLeft = Math.max(8, Math.min(Math.round(c.left), Math.round(vw - Math.min(listW, vw - 16) - 8)));
      list.style.left = `${clampedLeft}px`;
    }
  }

  function syncLayout(skipRender = false) {
    const target = shell || sheet;
    let bounds = null;
    let outerTop = null;
    if (target && target.isConnected) {
      bounds = target.getBoundingClientRect();
      outerTop = syncTopBar(target, bounds);
      syncNewChatBtn();
      syncRightToggleBtn();
    }
    positionControls();
    if (!host || !bounds) return;

    const sheetEl = document.querySelector('.agy-sheet') || target;
    const composerElement = sheetEl.querySelector('.surface-composer');
    const composer = composerElement?.getBoundingClientRect();
    const composerGroup = composerElement?.closest('[style*="--max-conversation-width"]')?.getBoundingClientRect();
    const column = composerGroup?.width ? composerGroup : composer;

    const topBar = document.querySelector('.agy-shell > .shrink-0');
    const topBarRect = topBar?.getBoundingClientRect();
    const outerRect = outerTop?.getBoundingClientRect();
    const hasInnerTop = topBarRect && topBarRect.height > 0 && topBarRect.height <= 64 && topBarRect.top <= bounds.top + 8;
    const topHeight = canvasFull
      ? Math.round(Math.max(outerRect?.bottom || 0, hasInnerTop ? topBarRect.bottom : 0) || bounds.top || 38)
      : Math.round((hasInnerTop ? topBarRect.height : 0) || 38);
    const originX = canvasFull ? 0 : bounds.left;
    const next = column?.width
      ? { l: Math.round(column.left - originX), r: Math.round(column.right - originX), t: topHeight }
      : { l: -1, r: -1, t: topHeight };

    if (next.l !== calmBox?.l || next.r !== calmBox?.r || next.t !== calmBox?.t) {
      calmBox = next;
      if (!skipRender) render();
    }
    shadow.querySelector('.panel').style.top = `${topHeight + 6}px`;
  }

  function setMode(t, off) {
    for (const e of modeNodes.keys()) if (!e.isConnected) modeNodes.delete(e);
    needsModeSync = false;
    const names = ['dark', 'light', 'dark-theme', 'light-theme', 'theme-dark', 'theme-light'];
    if (off) {
      for (const [e, old] of modeNodes) {
        if (e.isConnected) {
          e.classList.remove(...names);
          e.classList.add(...old);
        }
      }
      modeNodes.clear();
      return;
    }
    const rootEl = document.getElementById('root');
    const extra = [document.documentElement, rootEl].filter((e) => e && names.some((c) => e.classList.contains(c)));
    const nodes = [document.body, ...extra, ...document.querySelectorAll('#root .dark,#root .light')];
    for (const e of nodes) {
      if (!modeNodes.has(e)) modeNodes.set(e, names.filter((c) => e.classList.contains(c)));
      e.classList.remove(...names);
      e.classList.add('dark');
      if (e === document.body) e.classList.add('dark-theme', 'theme-dark');
    }
  }

  function hostIsLight() {
    if (shell?.closest?.('.light')) return true;
    const hasLight = !!document.querySelector('#root .light');
    const hasDark = !!document.querySelector('#root .dark');
    if (hasLight && !hasDark) return true;
    if (hasDark && !hasLight) return false;
    return false;
  }

  function hostPalette(off, t) {
    if (!off) return t;
    return hostIsLight()
      ? { panel: '#ffffff', card: '#f4f4f5', fg: '#18181b', muted: '#52525b', border: '#d4d4d8', accent: '#2563eb' }
      : { panel: '#18181b', card: '#27272a', fg: '#f4f4f5', muted: '#a1a1aa', border: '#3f3f46', accent: '#60a5fa' };
  }

  function sampleChrome() {
    const el = document.querySelector('.agy-shell');
    if (!el || originalChromeCaptured) return;
    const c = getComputedStyle(el);
    const light = hostIsLight();
    originalChrome = {
      color: c.getPropertyValue('--background').trim() || (light ? '#ffffff' : '#101010'),
      symbolColor: c.getPropertyValue('--foreground').trim() || (light ? '#1f2328' : '#cccccc')
    };
    originalChromeCaptured = true;
  }

  function appearance(t, off) {
    const full = !off && prefs.recolor;
    setMode(t, !full);

    const viewerReset = `
      body[data-aw-theme] .surface-composer,body[data-aw-theme] iframe,body[data-aw-theme] embed,body[data-aw-theme] object,body[data-aw-theme] .pdfViewer,body[data-aw-theme] .textLayer,body[data-aw-theme] [class*="pdf" i],body[data-aw-theme] [class*="pdf" i] *,body[data-aw-theme] .monaco-editor,body[data-aw-theme] .monaco-editor *,body[data-aw-theme] [class*="artifact" i],body[data-aw-theme] [class*="artifact" i] *,body[data-aw-theme] .markdown-body,body[data-aw-theme] .prose{text-shadow:none!important}
      body[data-aw-theme] iframe,body[data-aw-theme] embed,body[data-aw-theme] object,body[data-aw-theme] .pdfViewer,body[data-aw-theme] [class*="pdf" i]{isolation:isolate;color:initial}
      body[data-aw-theme] [class*="artifact" i]{isolation:isolate}
    `;
    const topBarReset = `
      html:has(> body[data-aw-theme]){background:${t.chrome}!important;background-color:${t.chrome}!important}
      body[data-aw-theme]{background:transparent!important;background-color:transparent!important}
      body[data-aw-theme] #root,body[data-aw-theme] [data-aw-shell-wrap]{background:transparent!important;background-color:transparent!important}
      body[data-aw-theme] [data-aw-topbar]:not([data-aw-fixed]){position:relative!important}
      body[data-aw-theme] [data-aw-topbar]{z-index:30!important;background:none!important;background-color:color-mix(in srgb,${t.chrome} 30%,transparent)!important;backdrop-filter:blur(10px)!important;-webkit-backdrop-filter:blur(10px)!important;border-bottom:0!important;border-color:transparent!important;color:${t.fg}!important}
      body[data-aw-theme] [data-aw-topbar-inner]{background:none!important;background-color:transparent!important;background-image:none!important;border-bottom:0!important;border-color:transparent!important;color:${t.fg}!important}
      body[data-aw-theme] [data-aw-topbar] button,body[data-aw-theme] [data-aw-topbar] [role="button"]{color:${t.fg}!important}
      body[data-aw-theme] [data-aw-topbar] button:not(:hover),body[data-aw-theme] [data-aw-topbar] [role="button"]:not(:hover){background:transparent!important;background-color:transparent!important;background-image:none!important}
      body[data-aw-theme] [data-aw-new-chat]{background:none!important;background-color:color-mix(in srgb,${t.card} 68%,transparent)!important;border-color:color-mix(in srgb,${t.border} 55%,transparent)!important;color:${t.fg}!important}
      body[data-aw-theme] [data-aw-new-chat]:hover{background:none!important;background-color:color-mix(in srgb,${t.accent} 20%,${t.card})!important;border-color:color-mix(in srgb,${t.accent} 45%,${t.border})!important}
      body[data-aw-theme] [data-aw-right-toggle-wrap]{background:none!important;background-color:transparent!important;background-image:none!important;border-color:transparent!important}
      body[data-aw-theme] [data-aw-right-toggle]:not(:hover){background:none!important;background-color:transparent!important;background-image:none!important;border-color:transparent!important}
      body[data-aw-theme] [data-aw-right-toggle]:hover{background-color:color-mix(in srgb,${t.fg} 12%,transparent)!important}
    `;

    if (off) {
      clearChromeTags();
      delete document.body.dataset.awTheme;
      delete document.body.dataset.awMode;
      style.textContent = '';
      host.style.colorScheme = hostIsLight() ? 'light' : 'dark';
    } else if (!full) {
      document.body.dataset.awTheme = t.id;
      delete document.body.dataset.awMode;
      host.style.colorScheme = 'dark';
      style.textContent = `
        ${topBarReset}
        body[data-aw-theme] .agy-shell{position:relative!important;isolation:isolate!important;background:transparent!important;--max-conversation-width:min(60rem,50vw)!important}
        @media(max-width:900px){body[data-aw-theme] .agy-shell{--max-conversation-width:100%!important}}
        body[data-aw-theme] .agy-inset-shell,body[data-aw-theme] .agy-sheet,body[data-aw-theme] .bg-sidebar{background:transparent!important;background-color:transparent!important}
        body[data-aw-theme] .agy-sheet{isolation:isolate;color:${t.fg};text-shadow:0 0 2px ${t.sky},0 0 6px ${t.sky},0 0 12px ${t.sky}}
        body[data-aw-theme] .agy-inset-shell > div:first-child > div:first-child,body[data-aw-theme] [aria-label="Sidebar"],body[data-aw-theme] nav.bg-sidebar{background-color:color-mix(in srgb,${t.chrome} 30%,transparent)!important;backdrop-filter:blur(10px)!important;-webkit-backdrop-filter:blur(10px)!important;border-right:1px solid color-mix(in srgb,${t.border} 30%,rgba(255,255,255,0.08))!important}
        body[data-aw-theme] .agy-shell > .shrink-0{position:relative!important;z-index:30!important;background-color:color-mix(in srgb,${t.chrome} 30%,transparent)!important;backdrop-filter:blur(10px)!important;-webkit-backdrop-filter:blur(10px)!important;border-bottom:0!important}
        body[data-aw-theme] .surface-composer{background:color-mix(in srgb,${t.border} 35%,transparent)!important;border:1px solid color-mix(in srgb,${t.border} 50%,transparent)!important;box-shadow:0 10px 32px rgba(0,0,0,0.25),0 0 0 1px color-mix(in srgb,${t.accent} 20%,transparent)!important;backdrop-filter:blur(16px)!important;-webkit-backdrop-filter:blur(16px)!important;color:var(--foreground);text-shadow:none}
        body[data-aw-theme] .surface-composer-card{background:color-mix(in srgb,${t.card} 85%,transparent)!important;box-shadow:none!important}
        ${viewerReset}
      `;
    } else {
      document.body.dataset.awTheme = t.id;
      document.body.dataset.awMode = 'dark';
      host.style.colorScheme = 'dark';
      const tokens = {
        secondary: `color-mix(in srgb,${t.accent} 22%,${t.panel})`,
        background: t.chrome,
        foreground: t.fg,
        'secondary-foreground': t.muted,
        'muted-foreground': t.muted,
        muted: t.card,
        card: t.card,
        'card-border': t.border,
        border: t.border,
        sidebar: t.chrome,
        'sidebar-muted': t.card,
        'sidebar-secondary': t.panel,
        'sidebar-accent': t.card,
        'sidebar-accent-foreground': t.fg,
        'sidebar-border': t.border,
        primary: t.accent,
        'primary-foreground': t.fg,
        'cta-foreground': t.sky,
        popover: t.panel,
        'popover-foreground': t.fg,
        accent: t.card,
        'accent-foreground': t.fg,
        input: t.border,
        ring: t.accent,
        surface: t.chrome,
        'surface-base': t.chrome,
        'surface-elevated': t.panel,
        'surface-1': t.panel,
        'surface-2': t.card,
        'surface-3': t.card,
        'surface-hover': `color-mix(in srgb,${t.fg} 8%,transparent)`,
        'surface-active': `color-mix(in srgb,${t.accent} 18%,${t.panel})`
      };
      const declarations = Object.entries(tokens)
        .flatMap(([k, v]) => [`--${k}:${v}!important`, `--color-${k}:${v}!important`])
        .join(';');
      const editor = `--editor-code-block-background:${t.panel}!important;--code-foreground:#e7c59e!important;--editor-selection-background:#9fbae133!important;--color-selection-background:#9fbae133!important;--glass-border:${t.border}!important;--glass:color-mix(in srgb,${t.card} 82%,transparent)!important;--glass-highlight:rgb(255 255 255 / .06)!important;--focus-ring-color:${t.accent}!important;--editor-line-number-foreground:${t.muted}!important;--color-editorLineNumber-foreground:${t.muted}!important;--titlebar-background:transparent!important;--titlebar-foreground:${t.fg}!important;--vscode-titleBar-activeBackground:transparent!important;--vscode-titleBar-activeForeground:${t.fg}!important;--vscode-titleBar-inactiveBackground:transparent!important;--vscode-titleBar-inactiveForeground:${t.muted}!important;`;
      style.textContent = `
        body[data-aw-theme],body[data-aw-theme] #root,body[data-aw-theme] #root .dark,body[data-aw-theme] #root .light,body[data-aw-theme] .agy-shell{${declarations};${editor}color-scheme:dark;color:${t.fg}}
        ${topBarReset}
        body[data-aw-theme] .agy-shell{position:relative!important;isolation:isolate!important;background:transparent!important;--max-conversation-width:min(60rem,50vw)!important}
        @media(max-width:900px){body[data-aw-theme] .agy-shell{--max-conversation-width:100%!important}}
        body[data-aw-theme] .agy-inset-shell,body[data-aw-theme] .agy-sheet,body[data-aw-theme] .bg-sidebar{background:transparent!important;background-color:transparent!important}
        body[data-aw-theme] .agy-sheet{isolation:isolate;text-shadow:0 0 2px ${t.sky},0 0 6px ${t.sky},0 0 12px ${t.sky}}
        body[data-aw-theme] .agy-inset-shell > div:first-child > div:first-child,body[data-aw-theme] [aria-label="Sidebar"],body[data-aw-theme] nav.bg-sidebar{background-color:color-mix(in srgb,${t.chrome} 30%,transparent)!important;backdrop-filter:blur(10px)!important;-webkit-backdrop-filter:blur(10px)!important;border-right:1px solid color-mix(in srgb,${t.border} 30%,rgba(255,255,255,0.08))!important}
        body[data-aw-theme] .agy-shell > .shrink-0{position:relative!important;z-index:30!important;background-color:color-mix(in srgb,${t.chrome} 30%,transparent)!important;backdrop-filter:blur(10px)!important;-webkit-backdrop-filter:blur(10px)!important;border-bottom:0!important}
        body[data-aw-theme] .agy-sidebar-row{--row-bg:transparent!important}
        body[data-aw-theme] .agy-sidebar-row:hover:not(.bg-sidebar-secondary){background-color:color-mix(in srgb,${t.fg} 7%,transparent)!important}
        body[data-aw-theme] .agy-sidebar-row.bg-sidebar-secondary,body[data-aw-theme] .agy-sidebar-row[data-active="true"],body[data-aw-theme] .agy-sidebar-row[data-selected="true"],body[data-aw-theme] .agy-sidebar-row[aria-current="page"]{background-color:color-mix(in srgb,${t.accent} 20%,${t.panel})!important;border:1px solid color-mix(in srgb,${t.accent} 35%,transparent)!important;box-shadow:0 2px 10px rgba(0,0,0,0.2)!important}
        body[data-aw-theme] :is(.agy-sidebar-row,[data-testid="conversation-row-history"]) .agy-row-actions::before{display:none!important;background:transparent!important}
        body[data-aw-theme] :is(.agy-sidebar-row,[data-testid="conversation-row-history"]) .agy-row-actions{background:transparent!important;backdrop-filter:none!important;-webkit-backdrop-filter:none!important;right:6px!important;gap:2px!important}
        body[data-aw-theme] .surface-opaque,body[data-aw-theme] .border-menu-border,body[data-aw-theme] [role="menu"],body[data-aw-theme] [data-radix-menu-content]{background-color:color-mix(in srgb,${t.panel} 88%,transparent)!important;backdrop-filter:blur(24px)!important;-webkit-backdrop-filter:blur(24px)!important;border:1px solid color-mix(in srgb,${t.border} 45%,transparent)!important;box-shadow:0 12px 36px rgba(0,0,0,0.45)!important;border-radius:8px!important}
        body[data-aw-theme] .agy-sheet [class*="pt-[30vh]"]{padding-top:0!important;justify-content:flex-end!important;padding-bottom:24px!important}
        body[data-aw-theme] .surface-composer{background:color-mix(in srgb,${t.border} 35%,transparent)!important;border:1px solid color-mix(in srgb,${t.border} 50%,transparent)!important;box-shadow:0 10px 32px rgba(0,0,0,0.25),0 0 0 1px color-mix(in srgb,${t.accent} 20%,transparent)!important;backdrop-filter:blur(16px)!important;-webkit-backdrop-filter:blur(16px)!important;text-shadow:none}
        body[data-aw-theme] .surface-composer-card{background:color-mix(in srgb,${t.card} 85%,transparent)!important;box-shadow:none!important}
        body[data-aw-theme] .agy-user-bubble{color:var(--foreground);text-shadow:none}
        body[data-aw-theme] .md-sticky-message-bleed,body[data-aw-theme] .md-sticky-message-bleed::before,body[data-aw-theme] .md-sticky-message-bleed::after{background:transparent!important}
        body[data-aw-theme] .agy-sheet [class*=bottom-0][class*=pointer-events-none]{background-image:none!important}
        body[data-aw-theme] .agy-sheet[data-sheet-inset] [data-main-content-body]{background-color:transparent!important}
        body[data-aw-theme] .agy-inset-shell [data-side-panel-body]{background-color:color-mix(in srgb,${t.panel} 76%,transparent)!important;border-left:1px solid color-mix(in srgb,${t.border} 35%,rgba(255,255,255,0.1))!important}
        body[data-aw-theme] ::selection{background:#a4bbe645}
        body[data-aw-theme] ::-webkit-scrollbar-thumb{background:color-mix(in srgb,${t.muted} 45%,transparent);border-radius:8px}
        body[data-aw-theme] input,body[data-aw-theme] textarea,body[data-aw-theme] [contenteditable=true]{caret-color:${t.fg}}
        ${viewerReset}
      `;
    }

    const ui = hostPalette(off, t);
    for (const k of ['panel', 'card', 'fg', 'muted', 'border', 'accent']) host.style.setProperty(`--aw-${k}`, ui[k]);
    try {
      const ff = getComputedStyle(shell || document.body).fontFamily;
      if (ff) host.style.setProperty('--aw-font', ff);
    } catch {}
    const colors = !off ? { color: isWin ? t.chrome : '#00000000', symbolColor: t.fg } : originalChrome;
    if (colors) windowAPI?.setTitleBarOverlay?.(colors)?.catch?.(() => {});
  }

  function apply() {
    if (!shadow) return;
    const t = current();
    const off = prefs.theme === 'off';
    if (!off && shell?.isConnected) syncTopBar(shell, shell.getBoundingClientRect());
    appearance(t, off);
    if (canvas) canvas.hidden = off;
    shadow.querySelectorAll('[data-theme]').forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.theme === prefs.theme)));
    const pause = shadow.querySelector('.pause');
    pause.textContent = prefs.paused ? 'Play' : 'Pause';
    pause.setAttribute('aria-pressed', String(prefs.paused));
    pause.disabled = off;

    const range = shadow.querySelector('input[type=range]');
    range.value = String(prefs.intensity);
    range.disabled = off;
    shadow.querySelector('.glyphs').value = prefs.glyphs;
    shadow.querySelector('.glyphs').disabled = off;
    shadow.querySelector('.scale').value = prefs.scale;
    shadow.querySelector('.scale').disabled = off;
    shadow.querySelector('.topbar-pos').value = prefs.topBarPos;
    shadow.querySelector('.recolor').checked = prefs.recolor;
    shadow.querySelector('.recolor').disabled = off;
    shadow.querySelector('.reactive').checked = prefs.reactive;
    shadow.querySelector('.reactive').disabled = off;
    shadow.querySelector('.quota-pref').checked = prefs.quota;
    shadow.querySelector('.value').textContent = `${prefs.intensity}%`;
    label();
    shadow.querySelector('.status').textContent = off ? 'Original appearance restored' : `${t.name} active`;
    render();
    syncLayout();
    schedule();
  }

  function mount() {
    const target = document.querySelector('.agy-shell') || document.querySelector('.agy-sheet');
    if (!target) return;
    host.style.visibility = 'visible';
    sheet = document.querySelector('.agy-sheet');
    const bounds = target.getBoundingClientRect();
    const outerTop = syncTopBar(target, bounds);
    const fullViewport = Boolean((outerTop || bounds.top > 1) && document.body);
    const desiredHost = fullViewport ? document.body : target;

    if (shell !== target || !canvas?.isConnected || canvas.parentNode !== desiredHost || canvasFull !== fullViewport) {
      resizeObserver?.disconnect();
      cancelAnimationFrame(resizeRaf);
      resizeRaf = 0;
      canvas?.remove();
      shell = target;
      canvasFull = fullViewport;
      sampleChrome();
      canvas = make('canvas', { id: 'agy-ascii-scene', 'aria-hidden': 'true' });
      Object.assign(canvas.style, {
        position: fullViewport ? 'fixed' : 'absolute',
        inset: '0',
        width: '100%',
        height: '100%',
        zIndex: '-1',
        pointerEvents: 'none'
      });
      desiredHost.prepend(canvas);
      ctx = canvas.getContext('2d', { alpha: false });
      resizeObserver = new ResizeObserver(() => {
        if (!resizeRaf) {
          resizeRaf = requestAnimationFrame(() => {
            resizeRaf = 0;
            if (!alive) return;
            resize();
            syncLayout(true);
            render();
          });
        }
      });
      resizeObserver.observe(shell);
      if (fullViewport && document.body) resizeObserver.observe(document.body);
      resize();
      apply();
    } else {
      if (needsModeSync && prefs.theme !== 'off' && prefs.recolor) setMode(current(), false);
      else needsModeSync = false;
      syncLayout();
    }
  }

  function resize() {
    const target = shell || sheet;
    if (!target) return;
    const r = target.getBoundingClientRect();
    const w = canvasFull && window.innerWidth > 0 ? window.innerWidth : r.width;
    const h = canvasFull && window.innerHeight > 0 ? window.innerHeight : canvasFull ? Math.max(r.bottom || 0, r.height) : r.height;
    const d = Math.min(devicePixelRatio || 1, 1.5);
    sceneWidth = w;
    sceneHeight = h;
    canvas.width = Math.round(w * d);
    canvas.height = Math.round(h * d);
    ctx.setTransform(d, 0, 0, d, 0, 0);
  }

  function render() {
    if (ctx && canvas && !canvas.hidden) {
      drawAgyScene(
        ctx,
        sceneWidth,
        sceneHeight,
        current(),
        time,
        0.35 + (0.65 * prefs.intensity) / 100,
        calmBox,
        { energy, pulse, glyphs: prefs.glyphs, scale: prefs.scale }
      );
    }
  }

  function stopPreviews() {
    cancelAnimationFrame(previewRaf);
    previewRaf = 0;
  }

  function drawPreview(c, t) {
    drawAgyScene(c.getContext('2d'), c.width, c.height, t, time, 1, null, { glyphs: prefs.glyphs });
    c.dataset.previewKey = prefs.glyphs;
  }

  function previews(all = false) {
    if (!shadow || !open) return;
    if (!all) {
      if (prefs.theme === 'off') return;
      const t = current();
      const c = shadow.querySelector(`[data-theme="${t.id}"] canvas`);
      if (c) drawPreview(c, t);
      return;
    }
    stopPreviews();
    for (const t of THEMES) {
      const c = shadow.querySelector(`[data-theme="${t.id}"] canvas`);
      if (c && c.dataset.previewKey !== prefs.glyphs) drawPreview(c, t);
    }
  }

  function schedule() {
    cancelAnimationFrame(raf);
    raf = 0;
    last = performance.now();
    if (alive && !suspended && !document.hidden && prefs.theme !== 'off' && (!prefs.paused || pulse > 0)) {
      raf = requestAnimationFrame(tick);
    }
  }

  function tick(now) {
    if (!alive || suspended) return;
    if (now - last >= 33) {
      const dt = Math.min((now - last) / 1000, 0.1);
      last = now;
      const target = prefs.reactive && agents > 0 ? 1 : 0;
      energy += (target - energy) * Math.min(1, dt * (target ? 1.2 : 0.6));
      if (energy < 0.002) energy = 0;
      pulse = Math.max(0, pulse - dt / 1.8);
      time += dt * (1 + 0.8 * energy);
      render();
      if (open && Math.floor(time * 5) !== lastPreview) {
        lastPreview = Math.floor(time * 5);
        previews();
      }
    }
    if (!prefs.paused || pulse > 0) raf = requestAnimationFrame(tick);
    else raf = 0;
  }

  function pauseActivity(keepAlive) {
    if (keepAlive) suspended = true;
    else alive = false;
    cancelAnimationFrame(raf);
    raf = 0;
    cancelAnimationFrame(resizeRaf);
    resizeRaf = 0;
    stopPreviews();
    clearTimeout(layoutTimer);
    layoutTimer = 0;
    clearInterval(quotaTimer);
    quotaTimer = 0;
    clearQuotaWork();
    observer?.disconnect();
    resizeObserver?.disconnect();
  }

  function resumeActivity() {
    suspended = false;
    observer?.observe(document.getElementById('root') || document.body, { childList: true, subtree: true });
    if (shell?.isConnected) {
      resizeObserver?.observe(shell);
      if (canvasFull && document.body) resizeObserver?.observe(document.body);
    } else {
      mount();
    }
    if (!quotaTimer) quotaTimer = setInterval(loadQuota, 60000);
    render();
    syncLayout();
    schedule();
    loadQuota();
  }

  function dispose() {
    pauseActivity(false);
    unhookAgents?.();
    cleanups.forEach((f) => f());
    clearChromeTags();
    setMode(current(), true);
    delete document.body.dataset.awTheme;
    delete document.body.dataset.awMode;
    canvas?.remove();
    host?.remove();
    style?.remove();
    if (originalChrome) windowAPI?.setTitleBarOverlay?.(originalChrome)?.catch?.(() => {});
    window.__agyWpInstalled = false;
  }

  async function start() {
    window.__agyWpDispose = dispose;
    listen(window, 'pagehide', (e) => {
      if (!e?.persisted) dispose();
      else pauseActivity(true);
    });
    listen(window, 'pageshow', (e) => {
      if (e?.persisted && alive && suspended) resumeActivity();
    });
    try {
      const data = native ? await native.get() : { [KEY]: localStorage.getItem(KEY) };
      if (data?.[KEY]) prefs = validate(JSON.parse(data[KEY]));
    } catch {}
    if (!alive) return;

    shell = document.querySelector('.agy-shell');
    sampleChrome();
    style = make('style', { id: 'agy-wallpaper-style' });
    document.head.append(style);
    build();
    mount();

    observer = new MutationObserver((records) => {
      if (records?.some((r) => [...(r.addedNodes || [])].some((n) => n.nodeType === 1))) needsModeSync = true;
      if (!layoutTimer) {
        layoutTimer = setTimeout(() => {
          layoutTimer = 0;
          mount();
        }, 120);
      }
    });
    observer.observe(document.getElementById('root') || document.body, { childList: true, subtree: true });

    loadQuota();
    quotaTimer = setInterval(loadQuota, 60000);
    listen(window, 'resize', () => {
      if (canvasFull) {
        resize();
        syncLayout(true);
        render();
      } else {
        syncLayout();
      }
    });
    listen(document, 'visibilitychange', () => {
      if (document.hidden) stopPreviews();
      else {
        render();
        syncLayout();
        loadQuota();
        if (open) previews(true);
      }
      schedule();
    });
    listen(reduced, 'change', () => {
      if (reduced.matches) {
        prefs.paused = true;
        apply();
        save();
      }
    });
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', start, { once: true });
  else start();
})();
