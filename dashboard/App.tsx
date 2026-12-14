import type { ReactNode } from 'react';
import { Wordmark } from './components/Logo';
import { PlayerSearch } from './components/PlayerSearch';
import { CreatorLinks } from './components/CreatorLinks';
import { Avatar, cx } from './components/ui';
import { href, navigate, useHashRoute, type Page } from './hooks/useHashRoute';
import { useSettings } from './hooks/useSettings';
import { ComparePage, FavoritesPage, HistoryPage, LobbyPage, MapsPage, OverviewPage, SettingsPage } from './pages';
import { useLang } from './hooks/useLang';
import { t, type Key } from '@shared/i18n';

/** Primary navigation items. */
const NAV: { page: Page; label: Key; icon: ReactNode }[] = [
  { page: 'overview', label: 'nav.profile', icon: <path d="M12 12a4 4 0 1 0 0-8 4 4 0 0 0 0 8zM4 21a8 8 0 0 1 16 0" /> },
  { page: 'compare', label: 'nav.compare', icon: <path d="M7 4v16M17 4v16M3 8h8M13 16h8" /> },
  { page: 'history', label: 'nav.history', icon: <path d="M12 7v5l3 2M3 12a9 9 0 1 0 3-6.7L3 8M3 3v5h5" /> },
  { page: 'settings', label: 'nav.settings', icon: <path d="M12 15a3 3 0 1 0 0-6 3 3 0 0 0 0 6zM19.4 15a1.7 1.7 0 0 0 .3 1.8l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.7 1.7 0 0 0-2.9 1.2V21a2 2 0 1 1-4 0v-.1a1.7 1.7 0 0 0-2.9-1.2l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1A1.7 1.7 0 0 0 3 14H3a2 2 0 1 1 0-4h.1a1.7 1.7 0 0 0 1.2-2.9l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1A1.7 1.7 0 0 0 10 3V3a2 2 0 1 1 4 0v.1a1.7 1.7 0 0 0 2.9 1.2l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.7 1.7 0 0 0 1.2 2.9H21a2 2 0 1 1 0 4h-.1a1.7 1.7 0 0 0-1.5 1z" /> },
];

const MOBILE_NAV: { page: Page; label: Key }[] = [
  { page: 'overview', label: 'nav.profile' },
  { page: 'compare', label: 'nav.compare' },
  { page: 'history', label: 'nav.history' },
  { page: 'lobby', label: 'title.room' },
  { page: 'favorites', label: 'title.favorites' },
  { page: 'settings', label: 'nav.settings' },
];

const TITLES: Record<Page, Key> = {
  overview: 'title.profile',
  compare: 'nav.compare',
  history: 'nav.history',
  lobby: 'title.room',
  maps: 'maps',
  favorites: 'title.favorites',
  settings: 'nav.settings',
};
/** Pages that belong to a menu entry for highlighting. */
const PARENT: Partial<Record<Page, Page>> = { maps: 'overview', lobby: 'overview', favorites: 'compare' };

export function App() {
  const route = useHashRoute();
  const { settings, ready, update } = useSettings();
  const active = PARENT[route.page] ?? route.page;
  const lang = useLang(settings.language);

  const body = !ready ? null : (() => {
    switch (route.page) {
      case 'overview':
        return <OverviewPage arg={route.arg} settings={settings} />;
      case 'compare':
        return <ComparePage arg={route.arg} settings={settings} />;
      case 'history':
        return <HistoryPage arg={route.arg} settings={settings} />;
      case 'lobby':
        return <LobbyPage arg={route.arg} settings={settings} />;
      case 'maps':
        return <MapsPage arg={route.arg} settings={settings} />;
      case 'favorites':
        return <FavoritesPage settings={settings} />;
      case 'settings':
        return <SettingsPage settings={settings} update={async (p) => void (await update(p))} />;
    }
  })();

  return (
    <div key={lang} className="st-root flex min-h-screen bg-ink-950">
      <aside className="sticky top-0 hidden h-screen w-60 shrink-0 flex-col border-r border-white/[0.05] bg-ink-900/60 px-3 py-5 md:flex">
        <a href={href('overview')} className="px-2">
          <Wordmark />
        </a>
        <nav className="mt-8 space-y-0.5" aria-label={t('nav.aria')}>
          {NAV.map((n) => (
            <a
              key={n.page}
              href={href(n.page)}
              aria-current={active === n.page ? 'page' : undefined}
              className={cx(
                'group flex items-center gap-3 rounded-lg px-3 py-2 text-[13px] font-semibold transition',
                active === n.page ? 'bg-ember-500/10 text-fog-100 shadow-[inset_2px_0_0_#ff6a1f]' : 'text-fog-400 hover:bg-white/[0.03] hover:text-fog-100',
              )}
            >
              <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" className={active === n.page ? 'text-ember-500' : ''} aria-hidden>
                {n.icon}
              </svg>
              {t(n.label)}
            </a>
          ))}
        </nav>
        <div className="mt-auto rounded-lg border border-white/[0.05] p-3 text-[11px] text-fog-500">
          {settings.myPlayerId ? (
            <button className="flex w-full items-center gap-2 text-left" onClick={() => navigate('overview')}>
              <Avatar src={null} name={settings.myNickname} size={24} />
              <span className="truncate font-semibold text-fog-300">{settings.myNickname}</span>
            </button>
          ) : (
            <a href={href('settings')} className="text-ember-400">
              {t('nav.link')} →
            </a>
          )}
          <CreatorLinks className="mt-3" />
          <p className="mt-2">{t('notAffiliated')}</p>
        </div>
      </aside>

      <div className="min-w-0 flex-1">
        <header className="sticky top-0 z-30 border-b border-white/[0.05] bg-ink-950/90 backdrop-blur">
          <div className="mx-auto flex max-w-[1280px] items-center gap-3 px-4 py-3 md:gap-4 md:px-6">
            <a href={href('overview')} className="shrink-0 md:hidden">
              <Wordmark />
            </a>
            <h1 className="hidden font-display text-[22px] font-bold uppercase tracking-wide md:block">{t(TITLES[route.page])}</h1>
            <div className="ml-auto w-full max-w-md">
              <PlayerSearch onSelect={(r) => (r.kind === 'player' ? navigate('overview', r.id) : navigate('lobby', r.id))} />
            </div>
          </div>
          <nav className="st-scroll flex gap-1.5 overflow-x-auto px-4 pb-2.5 md:hidden" aria-label={t('nav.aria')}>
            {MOBILE_NAV.map((n) => (
              <a
                key={n.page}
                href={href(n.page)}
                className={cx(
                  'whitespace-nowrap rounded-md px-2.5 py-1 text-[12px] font-semibold transition',
                  route.page === n.page ? 'bg-ember-500 text-ink-950' : 'bg-white/[0.03] text-fog-400 hover:text-fog-100',
                )}
              >
                {t(n.label)}
              </a>
            ))}
          </nav>
        </header>
        <main className="mx-auto max-w-[1280px] px-4 py-5 pb-12 md:px-6">{body}</main>
      </div>
    </div>
  );
}
