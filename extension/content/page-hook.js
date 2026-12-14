/**
 * Main-world helper injected into faceit.com (`world: "MAIN"`, `run_at: "document_start"`, `all_frames: true`).
 *
 * Reads Auto-Accept state synchronously from BOTH:
 *  - `document.documentElement.getAttribute('data-sykos-aa') === '1'`
 *  - `window.localStorage.getItem('sykos.aa') === '1'`
 * so it is active from the very first millisecond of page load (`document_start`),
 * across the top frame, all iframes, and all open/closed Shadow DOM roots.
 */
(() => {
  if (window.__sykosPageHookInstalled) return;
  window.__sykosPageHookInstalled = true;

  const ACCEPT_LABELS = [
    'accept',
    'accept match',
    'accept the match',
    'aceptar',
  'aceptado',
    'aceptar partida',
    'aceptar el partido',
    'accepter',
    'accepter le match',
    'akzeptieren',
    'spiel akzeptieren',
    'accetta',
    'accetta partita',
    'aceitar',
    'aceitar partida',
    'akceptuj',
    'akceptuj mecz',
    'kabul et',
    'maçı kabul et',
    'принять',
    'принять игру',
    'принять матч',
    'прийняти',
    'прийняти матч',
    '接受',
    '接受比赛',
    '수락',
    '매치 수락',
    '承認',
  ];

  const CONFIRMATION_CONTAINER_SELECTOR = [
    '[class*="ConfirmationStyledContainer" i]',
    '[class*="ModalContent" i]',
    '[role="dialog"]',
    '[role="alertdialog"]',
    '[aria-modal="true"]',
  ].join(', ');

  const INVITE_RE =
    /friend request|solicitud de amistad|party invite|invited you|te ha invitado|te invit[oó]|invitaci[oó]n(?:es)?(?: a (?:grupo|party|equipo|sala|lobby))?|join (?:team|party|lobby)|unirse a(?:l equipo| la sala|l grupo)|clan invite|invitaci[oó]n al clan|tournament|torneo|hub|cookie|gdpr|onetrust|consentimiento|terms of service|t[eé]rminos de servicio/i;

  const MATCH_READY_RE =
    /match ready|match found|your match is ready|ready check|check-?in|partida encontrada|tu partida est[aá] lista|partido encontrado|la partida est[aá] lista|spiel gefunden|partie trouv[eé]e|partita trovata|partida pronta|mecz znaleziony|ma[cç] bulundu|игра найдена|матч найден|гру знайдено/i;

  function isAutoAcceptEnabled() {
    try {
      if (document.documentElement?.getAttribute('data-sykos-aa') === '1') return true;
      if (window.localStorage?.getItem('sykos.aa') === '1') return true;
    } catch {
      /* ignore */
    }
    return false;
  }

  function norm(s) {
    return (s || '').replace(/\s+/g, ' ').trim().toLowerCase();
  }

  function isAcceptText(raw) {
    const text = norm(raw);
    if (!text || text.length > 48) return false;
    if (INVITE_RE.test(text)) return false;
    for (const label of ACCEPT_LABELS) {
      if (text === label) return true;
      if (text.startsWith(label)) {
        const rest = text.slice(label.length).replace(/^[\s(\[|:·\-]+/, '').replace(/[\s)\]]+$/, '');
        if (/^(?:\d+:)?\d+s?$/.test(rest)) return true;
      }
    }
    return false;
  }

  // 1. Track open & closed Shadow DOM roots
  const closedShadows = new WeakMap();
  const shadowHosts = new Set();
  const origAttachShadow = Element.prototype.attachShadow;
  if (typeof origAttachShadow === 'function') {
    Element.prototype.attachShadow = function (init) {
      const sr = origAttachShadow.call(this, init);
      try {
        closedShadows.set(this, sr);
        shadowHosts.add(this);
        this.setAttribute('data-sykos-has-shadow', '1');
      } catch {
        /* ignore */
      }
      return sr;
    };
  }

  function getShadow(el) {
    if (!(el instanceof Element)) return null;
    return el.shadowRoot || closedShadows.get(el) || null;
  }

  // 2. Capture FACEIT session Bearer token & active match/queue IDs
  let authHeader = null;
  let lastAcceptedKey = '';
  let lastAcceptedAt = 0;

  function captureAuth(headers) {
    if (!headers) return;
    try {
      if (headers instanceof Headers) {
        const a = headers.get('authorization') || headers.get('Authorization');
        if (a && /^Bearer\s+/i.test(a)) authHeader = a;
      } else if (Array.isArray(headers)) {
        for (const [k, v] of headers) {
          if (String(k).toLowerCase() === 'authorization' && /^Bearer\s+/i.test(String(v))) {
            authHeader = String(v);
          }
        }
      } else if (typeof headers === 'object') {
        for (const k of Object.keys(headers)) {
          if (k.toLowerCase() === 'authorization' && /^Bearer\s+/i.test(String(headers[k]))) {
            authHeader = String(headers[k]);
          }
        }
      }
    } catch {
      /* ignore */
    }
  }

  function getAuthToken() {
    if (authHeader) return authHeader;
    try {
      for (const store of [window.localStorage, window.sessionStorage]) {
        if (!store) continue;
        for (let i = 0; i < store.length; i++) {
          const k = store.key(i);
          if (!k) continue;
          const v = store.getItem(k);
          if (!v) continue;
          if (/^eyJ[a-zA-Z0-9_-]+\.[a-zA-Z0-9_-]+\.[a-zA-Z0-9_-]+$/.test(v.trim())) {
            return `Bearer ${v.trim()}`;
          }
          const m = v.match(/"(?:access_token|token|id_token)"\s*:\s*"(eyJ[^"]+)"/);
          if (m && m[1]) return `Bearer ${m[1]}`;
        }
      }
      const cookieMatch = document.cookie.match(/(?:^|;\s*)(?:t|access_token|faceit_token)=(eyJ[^;]+)/);
      if (cookieMatch && cookieMatch[1]) return `Bearer ${cookieMatch[1]}`;
    } catch {
      /* ignore */
    }
    return null;
  }

  const origFetch = window.fetch;
  const origOpen = XMLHttpRequest.prototype.open;
  const origSetHeader = XMLHttpRequest.prototype.setRequestHeader;

  async function acceptViaApi(matchId, queueId, readyCheckId) {
    const key = `${matchId || ''}:${queueId || ''}:${readyCheckId || ''}`;
    if (key === '::') return;
    if (Date.now() - lastAcceptedAt < 10000) return;
    lastAcceptedKey = key;
    lastAcceptedAt = Date.now();

    const token = getAuthToken();
    if (!token || typeof origFetch !== 'function') return;

    const headers = {
      Authorization: token,
      'Content-Type': 'application/json',
      Accept: 'application/json',
    };

    try {
      if (queueId && readyCheckId) {
        await origFetch(
          `https://www.faceit.com/api/queue/v1/queue/${encodeURIComponent(queueId)}/ready-check/${encodeURIComponent(readyCheckId)}`,
          {
            method: 'POST',
            headers,
            credentials: 'include',
            body: JSON.stringify({ accepted: true }),
          },
        ).catch(() => null);
      } else if (matchId) {
        await origFetch(`https://www.faceit.com/api/match/v2/match/${encodeURIComponent(matchId)}/checkin`, {
          method: 'POST',
          headers,
          credentials: 'include',
          body: '{}',
        }).catch(() => null);
      }
    } catch {
      /* ignore */
    }
  }

  function inspectPayloadForReadyCheck(rawText, urlHint) {
    if (!isAutoAcceptEnabled() || !rawText || typeof rawText !== 'string') return;
    if (!/ready|checkin|check_in|match_found|matchmaking|queue/i.test(rawText + ' ' + (urlHint || ''))) return;

    try {
      const matchIdMatch = rawText.match(/"(?:match_id|matchId)"\s*:\s*"(1-[0-9a-f-]{12,})"/i);
      const queueIdMatch = rawText.match(/"(?:queue_id|queueId)"\s*:\s*"([a-zA-Z0-9_-]{8,})"/i);
      const readyIdMatch = rawText.match(/"(?:ready_check_id|readyCheckId)"\s*:\s*"([a-zA-Z0-9_-]{8,})"/i);

      const isReadyState =
        /"(?:status|state|event|type)"\s*:\s*"[^"]*(?:READY|CHECK_IN|MATCH_FOUND|POPPED|PENDING)[^"]*"/i.test(rawText) ||
        /ready-check|checkin/i.test(urlHint || '');

      if (isReadyState && (matchIdMatch || (queueIdMatch && readyIdMatch))) {
        void acceptViaApi(matchIdMatch?.[1] || '', queueIdMatch?.[1] || '', readyIdMatch?.[1] || '');
        setTimeout(sweepAllRoots, 30);
        setTimeout(sweepAllRoots, 150);
      }
    } catch {
      /* ignore */
    }
  }

  // 2b. Capture real ELO delta & rankings from FACEIT's own internal web API responses
  function publishInternalTelemetry(patch) {
    try {
      const prev = JSON.parse(window.localStorage.getItem('sykos.liveTelemetry') || '{}');
      const next = { ...prev, ...patch, updatedAt: Date.now() };
      window.localStorage.setItem('sykos.liveTelemetry', JSON.stringify(next));
      window.dispatchEvent(new CustomEvent('sykos:live-telemetry', { detail: next }));
    } catch {
      /* ignore */
    }
  }

  function findArrayOfMatchObjects(node, depth = 0) {
    if (!node || typeof node !== 'object' || depth > 5) return null;
    if (Array.isArray(node)) {
      if (node.length > 0 && node[0] && typeof node[0] === 'object' && !Array.isArray(node[0])) {
        return node;
      }
      return null;
    }
    for (const key of ['payload', 'items', 'matches', 'history', 'results', 'data', 'games']) {
      if (node[key]) {
        const found = findArrayOfMatchObjects(node[key], depth + 1);
        if (found) return found;
      }
    }
    for (const val of Object.values(node)) {
      if (val && typeof val === 'object') {
        const found = findArrayOfMatchObjects(val, depth + 1);
        if (found) return found;
      }
    }
    return null;
  }

  function extractEloDeltaFromJson(data, targetPlayerId) {
    const rows = findArrayOfMatchObjects(data);
    if (!rows || !rows.length) return null;

    const entries = [];
    for (const row of rows) {
      if (!row || typeof row !== 'object') continue;
      const candidates = [row, row.stats, row.player, row.player_stats, row.elo_info, row.match].filter(
        (x) => x && typeof x === 'object',
      );
      let foundElo = null;
      let foundDelta = null;

      for (const c of candidates) {
        const rawDelta =
          c.elo_delta ??
          c.eloDelta ??
          c.elo_diff ??
          c.eloDiff ??
          c.elo_change ??
          c.eloChange ??
          c.eloGain ??
          c.elo_gain;
        const d = typeof rawDelta === 'number' ? rawDelta : typeof rawDelta === 'string' ? Number(rawDelta) : NaN;
        if (Number.isFinite(d) && d !== 0 && Math.abs(d) <= 150) {
          foundDelta = d;
        }

        const rawElo = c.elo ?? c.faceit_elo ?? c.new_elo ?? c.after_elo ?? c.eloAfter ?? c.i10;
        const e = typeof rawElo === 'number' ? rawElo : typeof rawElo === 'string' ? Number(rawElo) : NaN;
        if (Number.isFinite(e) && e >= 100 && e <= 6000) {
          foundElo = e;
        }
      }

      if (foundElo === null && foundDelta === null && targetPlayerId && row.teams && typeof row.teams === 'object') {
        for (const team of Object.values(row.teams)) {
          const players = Array.isArray(team?.players) ? team.players : Array.isArray(team?.roster) ? team.roster : [];
          const me = players.find((p) => String(p?.player_id ?? p?.id ?? '') === String(targetPlayerId));
          if (me) {
            const rawElo = me.elo ?? me.faceit_elo ?? me.new_elo ?? me.eloAfter;
            const e = typeof rawElo === 'number' ? rawElo : typeof rawElo === 'string' ? Number(rawElo) : NaN;
            if (Number.isFinite(e) && e >= 100 && e <= 6000) foundElo = e;
            const rawDelta = me.elo_delta ?? me.eloDelta ?? me.elo_diff ?? me.eloDiff;
            const d = typeof rawDelta === 'number' ? rawDelta : typeof rawDelta === 'string' ? Number(rawDelta) : NaN;
            if (Number.isFinite(d) && d !== 0 && Math.abs(d) <= 150) foundDelta = d;
            break;
          }
        }
      }

      if (foundElo !== null || foundDelta !== null) {
        entries.push({ elo: foundElo, delta: foundDelta });
      }
    }

    if (!entries.length) return null;
    if (entries[0].delta !== null) return entries[0].delta;
    if (entries.length >= 2 && entries[0].elo !== null && entries[1].elo !== null) {
      const diff = entries[0].elo - entries[1].elo;
      if (diff !== 0 && Math.abs(diff) <= 150) return diff;
    }
    try {
      const stored = JSON.parse(window.localStorage.getItem('sykos.liveTelemetry') || '{}');
      const curElo = Number(stored.currentElo);
      if (Number.isFinite(curElo) && entries[0].elo !== null) {
        const diff = curElo - entries[0].elo;
        if (diff !== 0 && Math.abs(diff) <= 150) return diff;
      }
    } catch {
      /* ignore */
    }
    return null;
  }

  function inspectTelemetryPayload(rawText, urlHint) {
    if (!rawText || typeof rawText !== 'string') return;
    const hint = urlHint || '';
    if (!/elo|ranking|leaderboard|history|stats|player|user/i.test(hint) && !/"elo/i.test(rawText.slice(0, 6000))) return;
    try {
      const patch = {};
      if (/history|stats/i.test(hint)) {
        const parsed = JSON.parse(rawText);
        const stored = JSON.parse(window.localStorage.getItem('sykos.liveTelemetry') || '{}');
        const delta = extractEloDeltaFromJson(parsed, stored.lastEloPlayerId || null);
        if (delta !== null) {
          patch.lastEloDelta = delta;
        }
      } else {
        const deltaMatch = rawText.match(/"(?:elo_delta|eloDelta|elo_diff|eloDiff|elo_change|eloChange)"\s*:\s*"?(-?\d{1,3})"?/);
        if (deltaMatch) {
          const d = Number(deltaMatch[1]);
          if (Number.isFinite(d) && d !== 0 && Math.abs(d) <= 150) {
            patch.lastEloDelta = d;
          }
        }
      }

      if (/ranking|leaderboard/i.test(hint)) {
        const posMatch = rawText.match(/"position"\s*:\s*(\d{1,7})/);
        if (posMatch) {
          const pos = Number(posMatch[1]);
          if (pos > 0) {
            if (/[?&]country=[a-z]{2}/i.test(hint)) patch.countryPosition = pos;
            else patch.regionPosition = pos;
          }
        }
      }

      if (Object.keys(patch).length > 0) {
        publishInternalTelemetry(patch);
      }
    } catch {
      /* ignore */
    }
  }

  // 2c. Fetch real last-match ELO delta in MAIN world (public stats/v1 without auth + authenticated match-history/v5)
  async function fetchRealEloDeltaInMainWorld(playerId) {
    if (!playerId || typeof origFetch !== 'function') return;
    publishInternalTelemetry({ lastEloPlayerId: String(playerId) });
    const token = getAuthToken();
    const authHeaders = { Accept: 'application/json' };
    if (token) authHeaders.Authorization = token;

    const pid = encodeURIComponent(playerId);
    const attempts = [
      // Public FACEIT stats v1 (must NOT include Authorization header or FACEIT rejects with 401/403)
      { url: `https://api.faceit.com/stats/v1/stats/time/users/${pid}/games/cs2?size=6`, init: { headers: { Accept: 'application/json' } } },
      { url: `/api/stats/v1/stats/time/users/${pid}/games/cs2?size=6`, init: { headers: { Accept: 'application/json' } } },
      // Authenticated match-history v5
      { url: `https://api.faceit.com/match-history/v5/players/${pid}/history/?page=0&size=5`, init: { credentials: 'include', headers: authHeaders } },
      { url: `/api/match-history/v5/players/${pid}/history/?page=0&size=5`, init: { credentials: 'include', headers: authHeaders } },
      { url: `https://api.faceit.com/match-history/v5/players/${pid}/games/cs2?page=0&size=5`, init: { credentials: 'include', headers: authHeaders } },
    ];

    for (const item of attempts) {
      try {
        const res = await origFetch(item.url, item.init);
        if (!res.ok) continue;
        const json = await res.json();
        const delta = extractEloDeltaFromJson(json, playerId);
        if (delta !== null) {
          publishInternalTelemetry({ lastEloDelta: delta, lastEloPlayerId: String(playerId) });
          return;
        }
      } catch {
        /* try next endpoint */
      }
    }
  }

  function scrapeAllShadowRootsForEloDelta(currentElo, nickname) {
    if (!currentElo || !nickname) return;
    try {
      const path = window.location.pathname.toLowerCase();
      if (!path.includes(`/players/${String(nickname).trim().toLowerCase()}`)) return;
      const eloStr = String(currentElo);
      const roots = [document];
      for (const host of shadowHosts) {
        const sr = getShadow(host);
        if (sr) roots.push(sr);
      }
      for (const el of document.querySelectorAll('*')) {
        if (el.id === 'sykostracker-root') continue;
        const sr = getShadow(el);
        if (sr && !roots.includes(sr)) roots.push(sr);
      }
      const rowRe = new RegExp(`\\b([WL])\\s*\\d{1,2}\\s*:\\s*\\d{1,2}\\b[\\s\\S]{0,60}?\\b${eloStr}\\b\\s*[↑↓▲▼+-]?\\s*(\\d{1,3})\\b`);
      for (const root of roots) {
        const els = root.querySelectorAll('tr, [role="row"], a, div, td, span');
        for (let i = 0; i < els.length; i++) {
          const el = els[i];
          if (el.closest && el.closest('#sykostracker-root')) continue;
          const txt = (el.innerText || el.textContent || '').replace(/\s+/g, ' ').trim();
          if (!txt || txt.length > 160 || !txt.includes(eloStr)) continue;
          const m = txt.match(rowRe);
          if (m) {
            const sign = m[1] === 'L' ? -1 : 1;
            const val = Number(m[2]);
            if (val > 0 && val <= 150) {
              publishInternalTelemetry({ lastEloDelta: sign * val });
              return;
            }
          }
        }
      }
    } catch {
      /* ignore */
    }
  }

  window.addEventListener('sykos:request-elo-delta', (ev) => {
    const pid = ev?.detail?.playerId;
    const curElo = ev?.detail?.currentElo;
    const nick = ev?.detail?.nickname;
    if (typeof curElo === 'number' && Number.isFinite(curElo)) {
      publishInternalTelemetry({ currentElo: curElo });
      if (nick) scrapeAllShadowRootsForEloDelta(curElo, nick);
    }
    if (pid) void fetchRealEloDeltaInMainWorld(String(pid));
  });

  const FACEIT_API_URL_RE = /(?:faceit\.com\/(?:api\/)?|api\.faceit\.com\/|\/api\/)(?:match|queue|matchmaking|ready|stats|ranking|leaderboard|player|history|user)/i;

  if (typeof origFetch === 'function') {
    window.fetch = function (input, init) {
      let url = '';
      try {
        url = typeof input === 'string' ? input : input instanceof Request ? input.url : '';
        if (init && init.headers) captureAuth(init.headers);
        if (input instanceof Request) captureAuth(input.headers);
      } catch {
        /* ignore */
      }
      const p = origFetch.apply(this, arguments);
      if (FACEIT_API_URL_RE.test(url)) {
        p.then((res) => {
          try {
            res
              .clone()
              .text()
              .then((txt) => { inspectPayloadForReadyCheck(txt, url); inspectTelemetryPayload(txt, url); })
              .catch(() => {});
          } catch {
            /* ignore */
          }
        }).catch(() => {});
      }
      return p;
    };
  }

  XMLHttpRequest.prototype.open = function (method, url) {
    try {
      this.__sykosUrl = String(url || '');
      this.addEventListener('load', () => {
        if (FACEIT_API_URL_RE.test(this.__sykosUrl || '')) {
          try {
            if (typeof this.responseText === 'string') {
              inspectPayloadForReadyCheck(this.responseText, this.__sykosUrl);
              inspectTelemetryPayload(this.responseText, this.__sykosUrl);
            }
          } catch {
            /* ignore */
          }
        }
      });
    } catch {
      /* ignore */
    }
    return origOpen.apply(this, arguments);
  };

  XMLHttpRequest.prototype.setRequestHeader = function (name, value) {
    try {
      if (String(name).toLowerCase() === 'authorization' && /^Bearer\s+/i.test(String(value))) {
        authHeader = String(value);
      }
    } catch {
      /* ignore */
    }
    return origSetHeader.apply(this, arguments);
  };

  const OrigWebSocket = window.WebSocket;
  if (typeof OrigWebSocket === 'function') {
    const WrappedWS = function (url, protocols) {
      const ws = protocols !== undefined ? new OrigWebSocket(url, protocols) : new OrigWebSocket(url);
      ws.addEventListener('message', (ev) => {
        if (typeof ev.data === 'string') {
          inspectPayloadForReadyCheck(ev.data, String(url || ''));
        }
      });
      return ws;
    };
    WrappedWS.prototype = OrigWebSocket.prototype;
    Object.setPrototypeOf(WrappedWS, OrigWebSocket);
    window.WebSocket = WrappedWS;
  }

  // 3. Multi-layer DOM + React Fiber + Keyboard click
  function invokeReactHandlers(el) {
    if (!(el instanceof HTMLElement)) return false;
    let invoked = false;

    const syntheticEvent = {
      type: 'click',
      target: el,
      currentTarget: el,
      bubbles: true,
      cancelable: true,
      defaultPrevented: false,
      isTrusted: true,
      button: 0,
      buttons: 1,
      nativeEvent: new MouseEvent('click', { bubbles: true, cancelable: true }),
      preventDefault() {
        this.defaultPrevented = true;
      },
      stopPropagation() {},
      persist() {},
    };

    let cur = el;
    for (let i = 0; cur && i < 12; i++) {
      try {
        const keys = Object.keys(cur);
        for (const k of keys) {
          if (k.startsWith('__reactProps$') || k.startsWith('__reactEventHandlers$')) {
            const props = cur[k];
            if (props && typeof props.onPointerDown === 'function') {
              syntheticEvent.currentTarget = cur;
              props.onPointerDown(syntheticEvent);
            }
            if (props && typeof props.onMouseDown === 'function') {
              syntheticEvent.currentTarget = cur;
              props.onMouseDown(syntheticEvent);
            }
            if (props && typeof props.onClick === 'function') {
              syntheticEvent.currentTarget = cur;
              props.onClick(syntheticEvent);
              invoked = true;
            }
            if (props && typeof props.onPress === 'function') {
              syntheticEvent.currentTarget = cur;
              props.onPress(syntheticEvent);
              invoked = true;
            }
          }
          if (k.startsWith('__reactFiber$') || k.startsWith('__reactInternalInstance$')) {
            let fiber = cur[k];
            for (let depth = 0; fiber && depth < 28; depth++) {
              const p = fiber.memoizedProps || fiber.pendingProps;
              if (p && typeof p.onClick === 'function') {
                p.onClick(syntheticEvent);
                invoked = true;
                break;
              }
              if (p && typeof p.onPress === 'function') {
                p.onPress(syntheticEvent);
                invoked = true;
                break;
              }
              fiber = fiber.return;
            }
          }
        }
      } catch {
        /* ignore */
      }
      if (invoked) break;
      cur = cur.parentElement;
    }

    return invoked;
  }

  function clickElementInMainWorld(el) {
    if (!(el instanceof HTMLElement)) return;
    try {
      el.focus?.();
    } catch {
      /* ignore */
    }
    const rect = el.getBoundingClientRect();
    const x = rect.left + rect.width / 2;
    const y = rect.top + rect.height / 2;
    const opts = { bubbles: true, cancelable: true, composed: true, view: window, clientX: x, clientY: y, button: 0, buttons: 1 };
    if (typeof PointerEvent === 'function') {
      el.dispatchEvent(new PointerEvent('pointerover', { ...opts, buttons: 0, pointerId: 1, pointerType: 'mouse', isPrimary: true }));
      el.dispatchEvent(new PointerEvent('pointerenter', { ...opts, bubbles: false, buttons: 0, pointerId: 1, pointerType: 'mouse', isPrimary: true }));
      el.dispatchEvent(new PointerEvent('pointerdown', { ...opts, pointerId: 1, pointerType: 'mouse', isPrimary: true }));
    }
    el.dispatchEvent(new MouseEvent('mouseover', { ...opts, buttons: 0 }));
    el.dispatchEvent(new MouseEvent('mousedown', opts));
    if (typeof PointerEvent === 'function') {
      el.dispatchEvent(new PointerEvent('pointerup', { ...opts, buttons: 0, pointerId: 1, pointerType: 'mouse', isPrimary: true }));
    }
    el.dispatchEvent(new MouseEvent('mouseup', { ...opts, buttons: 0 }));
    el.click();

    // Keyboard activation (Enter + Space) for AriaKit / Radix / React Aria buttons
    try {
      el.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', code: 'Enter', keyCode: 13, which: 13, bubbles: true, cancelable: true }));
      el.dispatchEvent(new KeyboardEvent('keyup', { key: 'Enter', code: 'Enter', keyCode: 13, which: 13, bubbles: true, cancelable: true }));
    } catch {
      /* ignore */
    }

    invokeReactHandlers(el);
  }

  window.addEventListener(
    'sykos:trigger-click',
    (ev) => {
      const target = ev.target;
      if (target instanceof HTMLElement) {
        const now = Date.now();
        const prev = clickedButtons.get(target) || 0;
        if (now - prev < 2500 || now - lastDomClickAt < 1500) return;
        clickedButtons.set(target, now);
        lastDomClickAt = now;
        clickElementInMainWorld(target);
      }
    },
    true,
  );

  function isElementVisible(el) {
    if (!(el instanceof HTMLElement)) return false;
    if (el.hidden || el.getAttribute('aria-hidden') === 'true') return false;
    if (el.disabled || el.getAttribute('aria-disabled') === 'true') return false;
    const style = window.getComputedStyle(el);
    if (style.display === 'none' || style.visibility === 'hidden' || style.pointerEvents === 'none') return false;
    const rect = el.getBoundingClientRect();
    return rect.width > 0 && rect.height > 0;
  }

  function hasValidContext(el) {
    if (
      el.closest(
        'nav, header, aside, footer, [id*="cookie" i], [class*="cookie" i], [id*="onetrust" i], [id*="cmp" i], [class*="notification" i], [class*="toast" i], [class*="invite" i], [class*="party" i], [class*="friend" i], [class*="chat" i], [class*="social" i], [data-testid*="invite" i], [data-testid*="party" i], [data-testid*="friend" i], [data-testid*="notification" i]',
      )
    ) {
      return false;
    }
    let sawMatchCue = false;
    let cur = el.parentNode;
    for (let depth = 0; cur && depth < 8; depth++) {
      if (cur instanceof ShadowRoot) {
        cur = cur.host;
        continue;
      }
      if (cur instanceof HTMLElement) {
        if (cur.tagName === 'BODY' || cur.tagName === 'HTML') break;
        const txt = norm(cur.textContent);
        if (txt.length <= 500) {
          if (INVITE_RE.test(txt)) return false;
          if (MATCH_READY_RE.test(txt)) sawMatchCue = true;
        }
        if (cur.matches && cur.matches('[class*="ConfirmationStyledContainer" i], [class*="matchready" i], [class*="match-ready" i], [class*="readycheck" i], [class*="ready-check" i]')) {
          sawMatchCue = true;
        }
        if (txt.length > 500) break;
      }
      cur = cur.parentNode;
    }
    const ownLabel = norm(el.innerText || el.textContent || el.getAttribute('aria-label') || '');
    if (/accept match|accept the match|aceptar partida|aceptar el partido|accepter le match|spiel akzeptieren|accetta partita|aceitar partida|akceptuj mecz|maçı kabul et|принять игру|принять матч|прийняти матч|接受比赛|매치 수락/.test(ownLabel)) {
      return true;
    }
    return sawMatchCue;
  }

  async function queryQueueStateAndAccept() {
    const token = getAuthToken();
    if (!token || typeof origFetch !== 'function') return;
    const headers = {
      Authorization: token,
      'Content-Type': 'application/json',
      Accept: 'application/json',
    };
    try {
      const stateRes = await origFetch('https://www.faceit.com/api/queue/v1/player/state', {
        headers,
        credentials: 'include',
      }).catch(() => null);
      if (stateRes && stateRes.ok) {
        const txt = await stateRes.text().catch(() => '');
        inspectPayloadForReadyCheck(txt, 'queue/v1/player/state');
      }
    } catch {
      /* ignore */
    }
  }

  function resolveClickableBtn(el) {
    const semantic = el.closest('button, [role="button"], a[role="button"]');
    if (semantic && !semantic.closest('#sykostracker-root')) return semantic;
    let cur = el;
    for (let depth = 0; cur && depth < 4; depth++) {
      if (cur.closest('#sykostracker-root')) break;
      const r = cur.getBoundingClientRect();
      if (r.width > 420 || r.height > 120) break;
      if (cur.tagName === 'BUTTON' || cur.getAttribute('role') === 'button' || cur.getAttribute('tabindex') === '0') {
        return cur;
      }
      cur = cur.parentElement;
    }
    return el;
  }

  const clickedButtons = new WeakMap();
  let lastDomClickAt = 0;

  function triggerMatchAccept(btn, rawEl) {
    const now = Date.now();
    const prevBtnClick = clickedButtons.get(btn) || 0;
    if (now - prevBtnClick < 2500 || now - lastDomClickAt < 1500) {
      return;
    }
    clickedButtons.set(btn, now);
    lastDomClickAt = now;

    clickElementInMainWorld(btn);
    if (btn !== rawEl && !btn.contains(rawEl)) {
      clickElementInMainWorld(rawEl);
    }
  }

  function scanRootForAccept(root) {
    // Fast-path: FACEIT's ready-check confirmation modal (style__ConfirmationStyledContainer / ModalContent)
    const modalButtons = root.querySelectorAll(
      '[class*="ConfirmationStyledContainer" i] button, [class*="ModalContent" i] button, [role="dialog"] button',
    );
    for (const btn of modalButtons) {
      if (!(btn instanceof HTMLElement) || btn.closest('#sykostracker-root')) continue;
      const txt = btn.innerText || btn.textContent || '';
      const aria = btn.getAttribute('aria-label') || '';
      if (!isAcceptText(txt) && !isAcceptText(aria)) continue;
      if (!isElementVisible(btn)) continue;
      if (!hasValidContext(btn)) continue;
      triggerMatchAccept(btn, btn);
      return true;
    }

    const candidates = root.querySelectorAll(
      'button, [role="button"], a[role="button"], input[type="button"], input[type="submit"], [data-testid*="accept" i], div, span, a, strong',
    );
    let fallbackMatch = null;
    for (const el of candidates) {
      if (!(el instanceof HTMLElement) || el.closest('#sykostracker-root')) continue;
      if (el.children.length > 5) continue;
      const txt = el instanceof HTMLInputElement ? el.value : el.innerText || el.textContent || '';
      const aria = el.getAttribute('aria-label') || '';
      const testid = el.getAttribute('data-testid') || '';
      if (!isAcceptText(txt) && !isAcceptText(aria) && !/accept/i.test(testid)) continue;
      if (!isElementVisible(el)) continue;
      if (!hasValidContext(el)) continue;

      const btn = resolveClickableBtn(el);
      if (!isElementVisible(btn)) continue;
      if (btn.closest(CONFIRMATION_CONTAINER_SELECTOR)) {
        triggerMatchAccept(btn, el);
        return true;
      }
      if (!fallbackMatch) fallbackMatch = { btn, el };
    }
    if (fallbackMatch) {
      triggerMatchAccept(fallbackMatch.btn, fallbackMatch.el);
      return true;
    }
    return false;
  }

  function sweepAllRoots() {
    if (!isAutoAcceptEnabled()) return;
    let found = scanRootForAccept(document);
    if (!found) {
      for (const host of shadowHosts) {
        const sr = getShadow(host);
        if (sr && scanRootForAccept(sr)) {
          found = true;
          break;
        }
      }
    }
    if (!found) {
      const allEls = document.querySelectorAll('*');
      for (const el of allEls) {
        if (el.id === 'sykostracker-root') continue;
        const sr = getShadow(el);
        if (sr && scanRootForAccept(sr)) {
          found = true;
          break;
        }
      }
    }

    if (found) {
      void queryQueueStateAndAccept();
    }
  }

  window.addEventListener('sykos:scan-accept-main', sweepAllRoots);
  window.addEventListener('storage', (ev) => { if (ev.key === 'sykos.aa' && isAutoAcceptEnabled()) sweepAllRoots(); });

  const mo = new MutationObserver(() => {
    if (isAutoAcceptEnabled()) sweepAllRoots();
  });
  const startObserver = () => {
    if (document.body) {
      mo.observe(document.body, { childList: true, subtree: true });
    }
  };
  if (document.body) startObserver();
  else document.addEventListener('DOMContentLoaded', startObserver, { once: true });

  setInterval(() => {
    if (isAutoAcceptEnabled()) sweepAllRoots();
  }, 300);

  setInterval(() => {
    if (isAutoAcceptEnabled() && window.top === window.self) {
      void queryQueueStateAndAccept();
    }
  }, 2500);
})();
