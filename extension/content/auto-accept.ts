/**
 * Match-found detection + Auto Accept engine for FACEIT.
 */

export const ACCEPT_LABELS = [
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

const DIALOG_SELECTOR = [
  '[role="dialog"]',
  '[role="alertdialog"]',
  '[aria-modal="true"]',
  '[class*="ConfirmationStyledContainer" i]',
  '[class*="ModalContent" i]',
  '[class*="modal" i]',
  '[class*="dialog" i]',
  '[class*="overlay" i]',
  '[class*="popup" i]',
  '[class*="portal" i]',
  '[class*="matchready" i]',
  '[class*="match-ready" i]',
  '[class*="readycheck" i]',
  '[class*="ready-check" i]',
  '[data-testid*="match" i]',
  '[data-testid*="ready" i]',
  '[data-testid*="accept" i]',
  '#parasite-container > div',
].join(', ');

export const INVITE_RE =
  /friend request|solicitud de amistad|party invite|invited you|te ha invitado|te invit[oó]|invitaci[oó]n(?:es)?(?: a (?:grupo|party|equipo|sala|lobby))?|join (?:team|party|lobby)|unirse a(?:l equipo| la sala|l grupo)|clan invite|invitaci[oó]n al clan|tournament|torneo|hub|cookie|gdpr|onetrust|consentimiento|terms of service|t[eé]rminos de servicio/i;

export const MATCH_READY_RE =
  /match ready|match found|your match is ready|ready check|check-?in|partida encontrada|tu partida est[aá] lista|partido encontrado|la partida est[aá] lista|spiel gefunden|partie trouv[eé]e|partita trovata|partida pronta|mecz znaleziony|ma[cç] bulundu|игра найдена|матч найден|гру знайдено/i;

const norm = (s: string | null | undefined) => (s ?? '').replace(/\s+/g, ' ').trim().toLowerCase();

export function isAcceptLabel(raw: string | null | undefined): boolean {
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

export function isVisible(el: Element): boolean {
  const h = el as HTMLElement;
  if (h.hidden || h.getAttribute('aria-hidden') === 'true') return false;
  if ((h as HTMLButtonElement).disabled || h.getAttribute('aria-disabled') === 'true') return false;
  const style = h.ownerDocument.defaultView?.getComputedStyle(h);
  if (style && (style.display === 'none' || style.visibility === 'hidden' || style.pointerEvents === 'none')) return false;
  const rect = h.getBoundingClientRect?.();
  if (rect && rect.width === 0 && rect.height === 0) return false;
  return true;
}

function getCandidateText(el: HTMLElement): string {
  if (el instanceof HTMLInputElement && (el.type === 'button' || el.type === 'submit')) {
    return el.value || '';
  }
  return el.innerText || el.textContent || '';
}

function resolveClickableTarget(el: HTMLElement): HTMLElement {
  const semanticBtn = el.closest<HTMLElement>('button, [role="button"], a[role="button"]');
  if (semanticBtn && !semanticBtn.closest('#sykostracker-root')) {
    return semanticBtn;
  }
  let cur: HTMLElement | null = el;
  for (let depth = 0; cur && depth < 4; depth++) {
    if (cur.closest('#sykostracker-root')) break;
    const rect = cur.getBoundingClientRect?.();
    if (rect && (rect.width > 420 || rect.height > 120)) break;
    if (cur.tagName === 'BUTTON' || cur.getAttribute('role') === 'button' || cur.getAttribute('tabindex') === '0') {
      return cur;
    }
    cur = cur.parentElement;
  }
  return el;
}

function queryAllButtons(root: ParentNode): HTMLElement[] {
  const seen = new Set<HTMLElement>();
  const out: HTMLElement[] = [];

  const push = (el: HTMLElement) => {
    if (seen.has(el) || el.closest('#sykostracker-root')) return;
    seen.add(el);
    out.push(el);
  };

  const visit = (node: ParentNode) => {
    node
      .querySelectorAll<HTMLElement>(
        'button, [role="button"], a[role="button"], input[type="button"], input[type="submit"], [data-testid*="accept" i]',
      )
      .forEach(push);

    node.querySelectorAll<HTMLElement>('div, span, a, p, strong').forEach((el) => {
      if (el.children.length > 4) return;
      const txt = el.textContent;
      if (txt && txt.length <= 48 && isAcceptLabel(txt)) {
        push(el);
      }
    });

    node.querySelectorAll<HTMLElement>('*').forEach((el) => {
      if (el.id !== 'sykostracker-root' && el.shadowRoot) visit(el.shadowRoot);
    });
  };

  visit(root);
  return out;
}

function hasMatchContext(el: HTMLElement, root: ParentNode): boolean {
  if (
    el.closest(
      'nav, header, aside, footer, [id*="cookie" i], [class*="cookie" i], [id*="onetrust" i], [id*="cmp" i], [class*="notification" i], [class*="toast" i], [class*="invite" i], [class*="party" i], [class*="friend" i], [class*="chat" i], [class*="social" i], [data-testid*="invite" i], [data-testid*="party" i], [data-testid*="friend" i], [data-testid*="notification" i]',
    )
  ) {
    return false;
  }

  let sawMatchCue = false;
  let cur: Node | null = el.parentNode;
  for (let depth = 0; cur && depth < 8 && cur !== root; depth++) {
    if (cur instanceof ShadowRoot) {
      cur = cur.host;
      continue;
    }
    if (cur instanceof HTMLElement) {
      if (cur.tagName === 'BODY' || cur.tagName === 'HTML') break;
      const ctxText = norm(cur.textContent);
      if (ctxText.length <= 500) {
        if (INVITE_RE.test(ctxText)) return false;
        if (MATCH_READY_RE.test(ctxText)) sawMatchCue = true;
      }
      if (cur.matches?.('[class*="ConfirmationStyledContainer" i], [class*="matchready" i], [class*="match-ready" i], [class*="readycheck" i], [class*="ready-check" i]')) {
        sawMatchCue = true;
      }
      if (ctxText.length > 500) break;
    }
    cur = cur.parentNode;
  }

  const ownLabel = norm(getCandidateText(el) || el.getAttribute('aria-label'));
  if (/accept match|accept the match|aceptar partida|aceptar el partido|accepter le match|spiel akzeptieren|accetta partita|aceitar partida|akceptuj mecz|maçı kabul et|принять игру|принять матч|прийняти матч|接受比赛|매치 수락/.test(ownLabel)) {
    return true;
  }

  return sawMatchCue;
}

export function findAcceptButton(root: ParentNode): HTMLElement | null {
  const candidates = queryAllButtons(root);
  let fallback: HTMLElement | null = null;
  for (const el of candidates) {
    const labelMatch =
      isAcceptLabel(getCandidateText(el)) ||
      isAcceptLabel(el.getAttribute('aria-label')) ||
      /accept/i.test(el.getAttribute('data-testid') ?? '');
    if (!labelMatch) continue;
    if (!isVisible(el)) continue;
    if (!hasMatchContext(el, root)) continue;
    const target = resolveClickableTarget(el);
    if (!isVisible(target)) continue;
    if (target.closest(DIALOG_SELECTOR)) return target;
    if (!fallback) fallback = target;
  }
  return fallback;
}

export interface AcceptEvents {
  onFound(button: HTMLElement): void;
  onGone(): void;
}

function soon(doc: Document, fn: () => void) {
  const win = doc.defaultView;
  if (!doc.hidden && win?.requestAnimationFrame) win.requestAnimationFrame(fn);
  else setTimeout(fn, 0);
}

export function watchMatchFound(doc: Document, ev: AcceptEvents): () => void {
  let current: HTMLElement | null = null;
  let scheduled = false;
  const observedRoots = new WeakSet<Node>();

  const obs = new MutationObserver((mutations) => {
    for (const m of mutations) {
      for (const node of m.addedNodes) {
        if (node instanceof HTMLElement && node.id !== 'sykostracker-root') {
          attachShadowObservers(node);
        }
      }
    }
    if (scheduled) return;
    scheduled = true;
    soon(doc, check);
  });

  const observeNode = (target: Node) => {
    if (observedRoots.has(target)) return;
    observedRoots.add(target);
    obs.observe(target, {
      childList: true,
      subtree: true,
      characterData: true,
      attributes: true,
      attributeFilter: ['class', 'style', 'hidden', 'aria-hidden', 'disabled', 'aria-disabled'],
    });
  };

  const attachShadowObservers = (rootNode: ParentNode) => {
    if (rootNode instanceof HTMLElement && rootNode.shadowRoot) {
      observeNode(rootNode.shadowRoot);
      attachShadowObservers(rootNode.shadowRoot);
    }
    rootNode.querySelectorAll?.<HTMLElement>('*').forEach((el) => {
      if (el.id !== 'sykostracker-root' && el.shadowRoot) {
        observeNode(el.shadowRoot);
        attachShadowObservers(el.shadowRoot);
      }
    });
  };

  const check = () => {
    scheduled = false;
    attachShadowObservers(doc);
    if (current && current.isConnected && isVisible(current)) {
      return;
    }
    const btn = findAcceptButton(doc);
    if (btn && btn !== current) {
      current = btn;
      ev.onFound(btn);
    } else if (!btn && current) {
      current = null;
      ev.onGone();
    }
  };

  if (doc.body) observeNode(doc.body);
  const poll = setInterval(check, 80);
  check();
  return () => {
    obs.disconnect();
    clearInterval(poll);
  };
}

export function safeClick(doc: Document, btn: HTMLElement): boolean {
  if (!btn.isConnected) return false;
  const fresh = findAcceptButton(doc);
  const target = fresh ?? btn;
  if (!target.isConnected || !isVisible(target)) return false;

  const win = doc.defaultView ?? window;
  try {
    target.focus?.();
  } catch {
    /* ignore */
  }

  const rect = target.getBoundingClientRect?.() ?? { left: 0, top: 0, width: 0, height: 0 };
  const clientX = rect.left + rect.width / 2;
  const clientY = rect.top + rect.height / 2;

  const eventInit: MouseEventInit = {
    bubbles: true,
    cancelable: true,
    composed: true,
    view: win,
    clientX,
    clientY,
    button: 0,
    buttons: 1,
  };

  if (typeof win.PointerEvent === 'function') {
    target.dispatchEvent(
      new win.PointerEvent('pointerover', { ...eventInit, buttons: 0, pointerId: 1, pointerType: 'mouse', isPrimary: true }),
    );
    target.dispatchEvent(
      new win.PointerEvent('pointerenter', { ...eventInit, bubbles: false, buttons: 0, pointerId: 1, pointerType: 'mouse', isPrimary: true }),
    );
    target.dispatchEvent(
      new win.PointerEvent('pointerdown', { ...eventInit, pointerId: 1, pointerType: 'mouse', isPrimary: true }),
    );
  }
  target.dispatchEvent(new win.MouseEvent('mouseover', { ...eventInit, buttons: 0 }));
  target.dispatchEvent(new win.MouseEvent('mousedown', eventInit));

  if (typeof win.PointerEvent === 'function') {
    target.dispatchEvent(
      new win.PointerEvent('pointerup', { ...eventInit, buttons: 0, pointerId: 1, pointerType: 'mouse', isPrimary: true }),
    );
  }
  target.dispatchEvent(new win.MouseEvent('mouseup', { ...eventInit, buttons: 0 }));
  target.click();

  // Trigger main-world React fiber + coordinate hit-test click
  try {
    target.dispatchEvent(
      new win.CustomEvent('sykos:trigger-click', {
        bubbles: true,
        detail: { x: clientX, y: clientY },
      }),
    );
  } catch {
    /* ignore */
  }

  return true;
}

export function beep() {
  try {
    const ctx = new AudioContext();
    const o = ctx.createOscillator();
    const g = ctx.createGain();
    o.type = 'triangle';
    o.frequency.value = 880;
    g.gain.setValueAtTime(0.0001, ctx.currentTime);
    g.gain.exponentialRampToValueAtTime(0.25, ctx.currentTime + 0.02);
    g.gain.exponentialRampToValueAtTime(0.0001, ctx.currentTime + 0.35);
    o.connect(g).connect(ctx.destination);
    o.start();
    o.stop(ctx.currentTime + 0.4);
    setTimeout(() => ctx.close(), 600);
  } catch {
    /* autoplay policies may block audio until user interaction */
  }
}
