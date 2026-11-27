/**
 * Content script for www.faceit.com.
 *
 * - Renders inside a Shadow DOM so FACEIT's styles and ours never mix.
 * - Also injects compact Repeek-style last-10-maps stats under each player card
 *   in the match room when enabled.
 */
import { Fragment, StrictMode, useEffect, useState } from 'react';
import { createRoot } from 'react-dom/client';
import css from '@dash/styles.css?inline';
import { contextValid, isContextInvalidated, storageGet, storageSet } from '@ext/compat/browser';
import { LogoMark } from '@dash/components/Logo';
import { PlayerOverview } from '@dash/components/PlayerOverview';
import { PvpPanel } from '@dash/components/PvpPanel';
import { Notice, Segmented, cx } from '@dash/components/ui';
import { useRpc } from '@dash/hooks/useRpc';
import { useSettings } from '@dash/hooks/useSettings';
import { useLang } from '@dash/hooks/useLang';
import { t } from '@shared/i18n';
import { rpc } from '@shared/rpc';
import { parseFaceitPath, type FaceitRoute } from '@shared/utils/faceit-url';
import { AcceptOverlay } from './AcceptOverlay';
import { MatchroomInlineStats } from './matchroom-inject';

import { onStorageChange } from '@ext/compat/browser';

function syncAutoAcceptFlag(s: { autoAccept?: { enabled?: boolean; acknowledged?: boolean } } | undefined) {
  const on = Boolean(s?.autoAccept?.enabled && s?.autoAccept?.acknowledged);
  if (on) {
    document.documentElement.setAttribute('data-sykos-aa', '1');
    try { window.localStorage.setItem('sykos.aa', '1'); } catch {}
    window.dispatchEvent(new Event('sykos:scan-accept-main'));
  } else {
    document.documentElement.removeAttribute('data-sykos-aa');
    try { window.localStorage.removeItem('sykos.aa'); } catch {}
  }
}

// Synchronize Auto-Accept flag to MAIN world immediately on script load & on every storage update
void storageGet<{ autoAccept?: { enabled?: boolean; acknowledged?: boolean } }>('sykos.settings', {}).then(syncAutoAcceptFlag);
onStorageChange('sykos.settings', (val) => syncAutoAcceptFlag(val as { autoAccept?: { enabled?: boolean; acknowledged?: boolean } }));

function useFaceitRoute(): FaceitRoute {
  const [route, setRoute] = useState(() => parseFaceitPath(location.pathname));
  useEffect(() => {
    let last = location.href;
    const check = () => {
      if (location.href === last) return;
      last = location.href;
      setRoute(parseFaceitPath(location.pathname));
    };

    const origPush = history.pushState;
    const origReplace = history.replaceState;
    history.pushState = function (...args) {
      origPush.apply(this, args);
      check();
    };
    history.replaceState = function (...args) {
      origReplace.apply(this, args);
      check();
    };
    window.addEventListener('popstate', check);
    window.addEventListener('hashchange', check);
    const timer = setInterval(check, 200);

    return () => {
      history.pushState = origPush;
      history.replaceState = origReplace;
      window.removeEventListener('popstate', check);
      window.removeEventListener('hashchange', check);
      clearInterval(timer);
    };
  }, []);
  return route;
}

const openDash = (hash: string) => void rpc('ui.openDashboard', { hash }).catch(() => undefined);

function Dock({ wide, title, children, link }: { wide?: boolean; title: string; children: React.ReactNode; link?: { label: string; hash: string } }) {
  const [open, setOpen] = useState<boolean | null>(null);
  useEffect(() => {
    storageGet<boolean>('sykos.dockOpen', true).then(setOpen);
  }, []);
  const set = (v: boolean) => {
    setOpen(v);
    void storageSet('sykos.dockOpen', v);
  };
  if (open === null) return null;
  if (!open)
    return (
      <button
        onClick={() => set(true)}
        title={`SykosTracker · ${title}`}
        className="group fixed right-0 top-1/3 z-[2147483646] flex flex-col items-center gap-2.5 rounded-l-2xl border border-r-0 border-ember-500/45 bg-ink-900/95 px-2.5 py-3.5 shadow-[0_12px_36px_rgba(0,0,0,0.85)] backdrop-blur-md transition-all hover:border-ember-400 hover:bg-ink-850 hover:pr-3.5"
      >
        <LogoMark size={22} />
        <span className="font-display text-[11px] font-bold uppercase tracking-[0.16em] text-fog-300 transition-colors group-hover:text-ember-300 [writing-mode:vertical-rl]">
          {title}
        </span>
      </button>
    );
  return (
    <aside
      className={cx(
        'st-scroll fixed right-3 top-[72px] z-[2147483646] flex max-h-[calc(100vh-84px)] flex-col overflow-hidden rounded-2xl border border-white/[0.12] bg-ink-950/[0.96] shadow-[0_28px_90px_-16px_rgba(0,0,0,.95),0_0_0_1px_rgba(255,106,31,0.08)] backdrop-blur-xl animate-rise',
        wide ? 'w-[min(780px,calc(100vw-24px))]' : 'w-[min(540px,calc(100vw-24px))]',
      )}
      aria-label="SykosTracker"
    >
      <header className="flex items-center gap-2 border-b border-white/[0.07] bg-gradient-to-r from-ember-500/[0.08] via-transparent to-transparent px-4 py-2.5">
        <LogoMark size={20} />
        <span className="font-display text-[15px] font-bold uppercase tracking-[0.08em]">
          Sykos<span className="text-ember-500">Tracker</span>
        </span>
        <span className="rounded bg-white/[0.06] px-1.5 py-0.5 font-display text-[10px] font-semibold uppercase tracking-[0.14em] text-fog-300">
          {title}
        </span>
        <button
          className="ml-auto inline-flex items-center gap-1 rounded-lg border border-ember-500/30 bg-ember-500/10 px-2.5 py-1 text-[11px] font-semibold text-ember-300 transition-colors hover:bg-ember-500/20 hover:text-ember-200"
          onClick={() => openDash(link?.hash ?? 'overview')}
        >
          {link?.label ?? t('fullAnalysis')} ↗
        </button>
        <button
          className="ml-1 grid h-7 w-7 place-items-center rounded-lg text-fog-400 transition-colors hover:bg-white/[0.08] hover:text-fog-100"
          onClick={() => set(false)}
          aria-label={t('panel.minimize')}
          title={t('panel.minimize')}
        >
          ✕
        </button>
      </header>
      <div className="st-scroll min-h-0 flex-1 overflow-y-auto p-3.5">{children}</div>
    </aside>
  );
}

function ProfilePanel({ nickname, myId }: { nickname: string; myId: string }) {
  const [tab, setTab] = useState<'profile' | 'pvp'>('profile');
  const other = useRpc('player.resolve', { query: nickname });
  const otherId = other.data?.id;
  const isMe = !!otherId && otherId === myId;
  return (
    <div className="space-y-3">
      {myId && !isMe && (
        <Segmented
          value={tab}
          onChange={setTab}
          options={[
            { key: 'profile', label: t('panel.stats') },
            { key: 'pvp', label: t('panel.vsYou') },
          ]}
        />
      )}
      {!myId && <Notice>{t('panel.linkFirst')}</Notice>}
      {tab === 'profile' || !myId || isMe ? (
        <PlayerOverview
          query={nickname}
          compact
          actions={(p) => (
            <button className="st-btn-ghost !py-1" onClick={() => openDash(`history/${encodeURIComponent(p.id)}`)}>
              {t('panel.fullHistory')} ↗
            </button>
          )}
        />
      ) : otherId ? (
        <PvpPanel meId={myId} otherId={otherId} compact />
      ) : null}
    </div>
  );
}

const isTopFrame = (() => {
  try {
    return window.top === window.self;
  } catch {
    return false;
  }
})();

function ContentApp() {
  const route = useFaceitRoute();
  const { settings, ready } = useSettings();

  useEffect(() => {
    if (isTopFrame && route.kind === 'room') void storageSet('sykos.lastRoom', { matchId: route.matchId, at: Date.now() });
  }, [route]);

  const lang = useLang(settings.language);
  if (!ready) return null;
  if (!isTopFrame) {
    return (
      <Fragment key={lang}>
        <AcceptOverlay settings={settings.autoAccept} />
      </Fragment>
    );
  }
  return (
    <Fragment key={lang}>
      <AcceptOverlay settings={settings.autoAccept} />
      {route.kind === 'profile' && settings.injectProfilePanel && (
        <Dock title={t('panel.profile')}>
          <ProfilePanel key={route.nickname} nickname={route.nickname} myId={settings.myPlayerId} />
        </Dock>
      )}
      {route.kind === 'room' && settings.injectLobbyPanel && (
        <MatchroomInlineStats key={`inline-${route.matchId}`} matchId={route.matchId} myPlayerId={settings.myPlayerId} />
      )}
    </Fragment>
  );
}

function mount() {
  if (document.getElementById('sykostracker-root')) return;
  const host = document.createElement('div');
  host.id = 'sykostracker-root';
  host.style.cssText = 'all:initial;position:fixed;top:0;left:0;width:0;height:0;z-index:2147483646;';
  const shadow = host.attachShadow({ mode: 'open' });
  const style = document.createElement('style');
  style.textContent = css;
  const app = document.createElement('div');
  app.className = 'st-root';
  shadow.append(style, app);
  document.documentElement.append(host);
  const root = createRoot(app);
  root.render(
    <StrictMode>
      <ContentApp />
    </StrictMode>,
  );

  const teardown = () => {
    clearInterval(watch);
    window.removeEventListener('unhandledrejection', swallow);
    document.querySelectorAll('[data-sykos-player-row]').forEach((el) => el.remove());
    root.unmount();
    host.remove();
  };
  const swallow = (ev: PromiseRejectionEvent) => {
    if (isContextInvalidated(ev.reason)) {
      ev.preventDefault();
      teardown();
    }
  };
  window.addEventListener('unhandledrejection', swallow);
  const watch = setInterval(() => {
    if (!contextValid()) teardown();
  }, 2000);
}

if (document.body) mount();
else document.addEventListener('DOMContentLoaded', mount, { once: true });
