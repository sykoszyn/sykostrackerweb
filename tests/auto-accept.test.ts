// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { findAcceptButton, isAcceptLabel, safeClick, watchMatchFound } from '@ext/content/auto-accept';

beforeEach(() => {
  document.body.innerHTML = '';
});

describe('match-found detection (Repeek logic)', () => {
  it('finds the accept button inside a standard match-found dialog', () => {
    document.body.innerHTML = `<div role="dialog"><h2>Match found!</h2><button>Decline</button><button> Accept </button></div>`;
    expect(findAcceptButton(document)?.textContent?.trim()).toBe('Accept');
  });

  it('matches labels with countdown timers like Repeek', () => {
    expect(isAcceptLabel('Accept')).toBe(true);
    expect(isAcceptLabel('ACCEPT (15)')).toBe(true);
    expect(isAcceptLabel('Aceptar · 12s')).toBe(true);
    expect(isAcceptLabel('Aceptado')).toBe(true);
    expect(isAcceptLabel('Aceptado (15)')).toBe(true);
    expect(isAcceptLabel('Accept 0:14')).toBe(true);
    expect(isAcceptLabel('Accept cookies')).toBe(false);
    expect(isAcceptLabel('Accept invite')).toBe(false);

    document.body.innerHTML = `<div role="dialog"><h2>Match ready</h2><button>ACCEPT (14)</button></div>`;
    expect(findAcceptButton(document)?.textContent?.trim()).toBe('ACCEPT (14)');
  });

  it('works for Spanish UI and portal containers without role="dialog"', () => {
    document.body.innerHTML = `<div class="portal-root"><div><p>¡Partida encontrada!</p><div><button>Rechazar</button><button>Aceptar</button></div></div></div>`;
    expect(findAcceptButton(document)?.textContent?.trim()).toBe('Aceptar');
  });

  it('finds the accept button inside an open Shadow DOM portal', () => {
    const host = document.createElement('div');
    document.body.appendChild(host);
    const shadow = host.attachShadow({ mode: 'open' });
    shadow.innerHTML = `<div class="ready-check-modal"><span>Match found</span><button id="shadow-accept">Accept</button></div>`;
    expect(findAcceptButton(document)?.id).toBe('shadow-accept');
  });

  it('ignores party invites and cookie banners', () => {
    document.body.innerHTML = `<div role="dialog"><p>Match ready? Sykos invited you to a party</p><button>Accept</button></div>`;
    expect(findAcceptButton(document)).toBeNull();
    document.body.innerHTML = `<div role="dialog"><p>Cookie preferences</p><button>Accept</button></div>`;
    expect(findAcceptButton(document)).toBeNull();
    document.body.innerHTML = `<div class="party-invite-toast"><p>BAWP te ha invitado a su sala</p><button>Aceptar</button></div>`;
    expect(findAcceptButton(document)).toBeNull();
    document.body.innerHTML = `<div role="dialog"><p>Notification without match ready cue</p><button>Aceptar</button></div>`;
    expect(findAcceptButton(document)).toBeNull();
  });

  it('ignores hidden/disabled buttons', () => {
    document.body.innerHTML = `<div role="dialog">Match found<button disabled>Accept</button><button style="display:none">Accept</button></div>`;
    expect(findAcceptButton(document)).toBeNull();
  });

  it('safeClick dispatches mousedown, mouseup and native click', () => {
    document.body.innerHTML = `<div role="dialog">Your match is ready<button id="a">Accept</button></div>`;
    const btn = findAcceptButton(document)!;
    const events: string[] = [];
    btn.addEventListener('mousedown', () => events.push('mousedown'));
    btn.addEventListener('mouseup', () => events.push('mouseup'));
    btn.addEventListener('click', () => events.push('click'));
    expect(safeClick(document, btn)).toBe(true);
    expect(events).toEqual(['mousedown', 'mouseup', 'click']);
    document.body.innerHTML = '';
    expect(safeClick(document, btn)).toBe(false);
  });

  it('detects the prompt in a background tab / minimized window (no animation frames)', async () => {
    Object.defineProperty(document, 'hidden', { configurable: true, get: () => true });
    const raf = vi.fn();
    vi.stubGlobal('requestAnimationFrame', raf);
    const found = vi.fn();
    const stop = watchMatchFound(document, { onFound: found, onGone: () => undefined });
    document.body.innerHTML = `<div role="dialog">Match found<button>Accept</button></div>`;
    await new Promise((r) => setTimeout(r, 20));
    expect(found).toHaveBeenCalledTimes(1);
    expect(raf).not.toHaveBeenCalled();
    stop();
    vi.unstubAllGlobals();
    delete (document as { hidden?: boolean }).hidden;
  });
});
