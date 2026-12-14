/**
 * Popup — clean tactical telemetry card + instant Auto-Accept status & controls.
 */
import { StrictMode, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { getURL, openTab } from '@ext/compat/browser';
import { LogoMark } from '@dash/components/Logo';
import { AutoAcceptSwitch, LanguageSelect, NicknameForm } from '@dash/components/Simple';
import { useLang } from '@dash/hooks/useLang';
import { t } from '@shared/i18n';
import { CreatorLinks } from '@dash/components/CreatorLinks';
import { Avatar, ErrorBox, LevelBadge, ResultChip, Skeleton } from '@dash/components/ui';
import { useRpc } from '@dash/hooks/useRpc';
import { useSettings } from '@dash/hooks/useSettings';
import type { Settings } from '@shared/types/settings';
import { fmt, pct, ratio } from '@shared/utils/format';
import { todaySession } from '@shared/utils/encounters';
import { LevelBar } from '@dash/components/LevelBar';
import { isUnrankedS10 } from '@shared/utils/levels';
import '@dash/styles.css';

const open = (hash: string) => openTab(getURL(`dashboard/index.html#${hash}`)).then(() => window.close());

function ProfileCard({ id, onChange }: { id: string; onChange: () => void }) {
  const p = useRpc('player.resolve', { query: id });
  const life = useRpc('player.lifetime', { id });
  const recent = useRpc('player.recent', { id, limit: 20 });
  const err = p.error ?? life.error;
  if (err) return <ErrorBox error={err} onRetry={() => p.reload()} />;
  if (!p.data) return <Skeleton className="h-[118px]" />;
  const today = todaySession(recent.data ?? []);
  const unranked = isUnrankedS10(p.data.level, p.data.elo, recent.data);
  return (
    <div className="st-card st-glow overflow-hidden p-3.5">
      <div className="absolute inset-0 st-hatch opacity-35" />
      <div className="relative flex items-center gap-3">
        <Avatar src={p.data.avatar} name={p.data.nickname} size={42} />
        <div className="min-w-0 flex-1">
          <div className="truncate font-display text-[18px] font-bold uppercase leading-tight tracking-wide">{p.data.nickname}</div>
          <button className="text-[11px] font-medium text-fog-400 transition-colors hover:text-ember-400" onClick={onChange}>
            {t('nick.change')}
          </button>
        </div>
        <LevelBadge level={p.data.level} unranked={unranked} size={30} />
        <div className="text-right">
          <div className="st-num text-[16px] leading-none text-ember-400">{unranked ? 'SIN RANGO' : fmt(p.data.elo)}</div>
          <div className="text-[10px] font-semibold uppercase tracking-widest text-fog-500">{unranked ? 'SEASON 10' : 'ELO'}</div>
        </div>
      </div>
      <div className="relative mt-3 flex items-center justify-between border-t border-white/[0.07] pt-2.5 text-[12px]">
        <span className="text-fog-400">
          WR <b className="text-fog-100">{pct(life.data?.winRate)}</b>
        </span>
        <span className="text-fog-400">
          K/D <b className="text-fog-100">{ratio(life.data?.kd)}</b>
        </span>
        <span className="flex gap-1" title={t('lastN', { n: 5 })}>
          {(recent.data ?? []).slice(0, 5).map((l) => (
            <ResultChip key={l.matchId} win={l.win} />
          ))}
        </span>
      </div>
      <LevelBar elo={p.data.elo} level={p.data.level} recentLines={recent.data} className="relative mt-3" />
      {today.matches > 0 && (
        <div className="relative mt-2.5 flex items-center justify-between rounded-lg border border-white/[0.05] bg-white/[0.03] px-2.5 py-1.5 text-[12px]">
          <span className="font-medium text-fog-400">{t('today')}</span>
          <span>
            <b className="text-win">{today.wins}{t('w')}</b> <span className="text-fog-500">·</span> <b className="text-loss">{today.losses}{t('l')}</b>
            <span className="text-fog-500"> · K/D </span>
            <b className="text-fog-100">{ratio(today.kd)}</b>
          </span>
        </div>
      )}
    </div>
  );
}

function Popup() {
  const { settings, ready, update } = useSettings();
  const [editing, setEditing] = useState(false);
  const up = (p: Partial<Settings>) => update(p);
  const lang = useLang(settings.language);
  const aaOn = settings.autoAccept.enabled && settings.autoAccept.acknowledged;

  return (
    <div key={lang} className="st-root w-[336px] space-y-3.5 bg-ink-950 p-4">
      <header className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <LogoMark size={22} />
          <div>
            <div className="font-display text-[18px] font-bold uppercase leading-none tracking-[0.06em]">
              Sykos<span className="text-ember-500">Tracker</span>
            </div>
            <p className="mt-0.5 text-[11px] text-fog-500">{t('popup.tagline')}</p>
          </div>
        </div>
        <LanguageSelect settings={settings} update={up} className="!w-[92px] shrink-0 !px-2 !py-1 !text-[11px]" />
      </header>

      {!ready ? (
        <Skeleton className="h-[118px]" />
      ) : settings.myPlayerId && !editing ? (
        <ProfileCard id={settings.myPlayerId} onChange={() => setEditing(true)} />
      ) : (
        <NicknameForm settings={settings} update={up} autoFocus onDone={() => setEditing(false)} />
      )}

      <div className="rounded-xl border border-white/[0.07] bg-ink-900/70 p-3">
        <div className="mb-2 flex items-center justify-between">
          <span className="st-label">Ready Check</span>
          <span
            className={
              aaOn
                ? 'inline-flex items-center gap-1.5 rounded-full bg-win/15 px-2 py-0.5 text-[10px] font-bold uppercase tracking-wider text-win ring-1 ring-inset ring-win/30'
                : 'inline-flex items-center gap-1.5 rounded-full bg-white/[0.05] px-2 py-0.5 text-[10px] font-bold uppercase tracking-wider text-fog-400'
            }
          >
            <span className={aaOn ? 'h-1.5 w-1.5 animate-pulse rounded-full bg-win' : 'h-1.5 w-1.5 rounded-full bg-fog-500'} />
            {aaOn ? 'ACTIVE' : 'OFF'}
          </span>
        </div>
        <AutoAcceptSwitch settings={settings} update={up} />
      </div>

      <footer className="grid grid-cols-2 gap-2 pt-0.5">
        <button className="st-btn-primary w-full text-[12px]" onClick={() => open('overview')}>
          {t('popup.full')} ↗
        </button>
        <button className="st-btn-ghost w-full text-[12px]" onClick={() => open('settings')}>
          {t('nav.settings')}
        </button>
      </footer>
      <CreatorLinks compact />
    </div>
  );
}

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <Popup />
  </StrictMode>,
);
