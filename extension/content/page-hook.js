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

  const INVITE_RE =
    /friend request|solicitud de amistad|party invite|invitaci[oó]n a (?:grupo|party|equipo)|join team|unirse al equipo|cookie|gdpr|onetrust|consentimiento|terms of service|t[eé]rminos de servicio/i;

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
      const escaped = label.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      const re = new RegExp(`^${escaped}(?:\\s*[\\(\\[|:·\\-]?\\s*(?:\\d+:)?\\d+\\s*s?\\)?\\]?)?$`, 'i');
      if (re.test(text)) return true;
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
    if (key === lastAcceptedKey && Date.now() - lastAcceptedAt < 4000) return;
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
      }
      if (matchId) {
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
      if (/faceit\.com\/api\/(match|queue|matchmaking|ready)/i.test(url)) {
        p.then((res) => {
          try {
            res
              .clone()
              .text()
              .then((txt) => inspectPayloadForReadyCheck(txt, url))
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
        if (/faceit\.com\/api\/(match|queue|matchmaking|ready)/i.test(this.__sykosUrl || '')) {
          try {
            if (typeof this.responseText === 'string') {
              inspectPayloadForReadyCheck(this.responseText, this.__sykosUrl);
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
        clickElementInMainWorld(target);
        const rect = target.getBoundingClientRect();
        const x = rect.left + rect.width / 2;
        const y = rect.top + rect.height / 2;
        if (x > 0 || y > 0) {
          const hit = document.elementFromPoint(x, y);
          if (hit instanceof HTMLElement && hit !== target && !hit.closest('#sykostracker-root')) {
            clickElementInMainWorld(hit);
          }
        }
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
    if (el.closest('nav, footer, [id*="cookie" i], [class*="cookie" i], [id*="onetrust" i], [id*="cmp" i]')) return false;
    let cur = el.parentNode;
    for (let depth = 0; cur && depth < 4; depth++) {
      if (cur instanceof ShadowRoot) {
        cur = cur.host;
        continue;
      }
      if (cur instanceof HTMLElement) {
        if (cur.tagName === 'BODY' || cur.tagName === 'HTML') break;
        const txt = norm(cur.textContent);
        if (txt.length > 180) break;
        if (INVITE_RE.test(txt)) return false;
      }
      cur = cur.parentNode;
    }
    return true;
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

  function scanRootForAccept(root) {
    const candidates = root.querySelectorAll(
      'button, [role="button"], a[role="button"], input[type="button"], input[type="submit"], [data-testid*="accept" i], div, span, a, strong',
    );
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
      clickElementInMainWorld(btn);
      if (btn !== el) clickElementInMainWorld(el);
      const rect = btn.getBoundingClientRect();
      const x = rect.left + rect.width / 2;
      const y = rect.top + rect.height / 2;
      if (x > 0 && y > 0) {
        const hit = document.elementFromPoint(x, y);
        if (hit instanceof HTMLElement && hit !== btn && hit !== el && !hit.closest('#sykostracker-root')) {
          clickElementInMainWorld(hit);
        }
      }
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
  }, 90);

  setInterval(() => {
    if (isAutoAcceptEnabled() && window.top === window.self) {
      void queryQueueStateAndAccept();
    }
  }, 2500);
})();
