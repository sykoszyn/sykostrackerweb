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
import { contextValid, isContextInvalidated, onStorageChange, storageGet, storageSet } from '@ext/compat/browser';
import { LogoMark } from '@dash/components/Logo';
import { PlayerSearch } from '@dash/components/PlayerSearch';
import { Avatar, Empty, ErrorBox, Flag, FormStrip, LevelBadge, MapBadge, Notice, Segmented, Skeleton, cx } from '@dash/components/ui';
import { useRpc } from '@dash/hooks/useRpc';
import { useSettings } from '@dash/hooks/useSettings';
import { useLang } from '@dash/hooks/useLang';
import { t } from '@shared/i18n';
import { rpc } from '@shared/rpc';
import { currentStreak, formSummary } from '@shared/utils/analytics';
import { countSeason10Placements, isUnrankedS10, SEASON_10_PLACEMENTS } from '@shared/utils/levels';
import { date, fmt, pct, ratio } from '@shared/utils/format';
import { parseFaceitPath, type FaceitRoute } from '@shared/utils/faceit-url';
import { mapLabel } from '@shared/utils/maps';
import { AcceptOverlay } from './AcceptOverlay';
import { MatchroomInlineStats } from './matchroom-inject';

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

function Dock({ title, children, link }: { title: string; children: React.ReactNode; link?: { label: string; hash: string } }) {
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
        className="group fixed right-4 top-[74px] z-[2147483646] inline-flex items-center gap-2 rounded-lg border border-white/[0.12] bg-[#111318] px-3 py-1.5 text-[12px] font-semibold text-fog-200 shadow-[0_8px_24px_rgba(0,0,0,0.75)] transition-colors hover:border-ember-500/60 hover:bg-[#171a21] hover:text-white"
      >
        <LogoMark size={16} />
        <span>SykosTracker</span>
      </button>
    );
  return (
    <aside
      className="st-scroll fixed right-4 top-[74px] z-[2147483646] flex max-h-[calc(100vh-90px)] w-[min(410px,calc(100vw-32px))] flex-col overflow-hidden rounded-xl border border-white/[0.1] bg-[#0d0f13] shadow-[0_20px_50px_rgba(0,0,0,0.88)]"
      aria-label="SykosTracker"
    >
      <header className="flex items-center gap-2 border-b border-white/[0.07] bg-[#12151b] px-3.5 py-2">
        <LogoMark size={16} />
        <span className="font-display text-[13px] font-bold uppercase tracking-[0.06em] text-fog-100">
          Sykos<span className="text-ember-500">Tracker</span>
        </span>
        <span className="text-[11px] text-fog-500">· {title}</span>
        <button
          className="ml-auto inline-flex items-center gap-1 rounded-md px-2 py-1 text-[11px] font-medium text-fog-300 transition-colors hover:bg-white/[0.06] hover:text-ember-400"
          onClick={() => openDash(link?.hash ?? 'overview')}
        >
          Dashboard ↗
        </button>
        <button
          className="grid h-6 w-6 place-items-center rounded-md text-[12px] text-fog-400 transition-colors hover:bg-white/[0.07] hover:text-fog-100"
          onClick={() => set(false)}
          aria-label={t('panel.minimize')}
          title={t('panel.minimize')}
        >
          ✕
        </button>
      </header>
      <div className="st-scroll min-h-0 flex-1 overflow-y-auto p-3">{children}</div>
    </aside>
  );
}

function CompactVsView({ meId, otherId, onClearOther }: { meId: string; otherId: string; onClearOther?: () => void }) {
  const [relFilter, setRelFilter] = useState<'all' | 'enemy' | 'teammate'>('all');
  const me = useRpc('player.resolve', { query: meId });
  const other = useRpc('player.resolve', { query: otherId });
  const otherL = useRpc('player.lifetime', { id: otherId });
  const pvp = useRpc('pvp.analyze', { meId, otherId });

  if (meId === otherId) return <Notice>{t('pvp.ownProfile')}</Notice>;
  if (other.error) return <ErrorBox error={other.error} />;

  const r = pvp.data;
  const timeline = (r?.timeline ?? []).filter((x) => relFilter === 'all' || x.relation === relFilter);

  return (
    <div className="space-y-2.5">
      {other.data ? (
        <div className="flex items-center gap-2.5 rounded-lg border border-white/[0.07] bg-[#13161d] px-3 py-2">
          <Avatar src={other.data.avatar} name={other.data.nickname} size={34} />
          <div className="min-w-0 flex-1">
            <div className="flex items-center gap-1.5">
              <span className="truncate font-display text-[15px] font-bold uppercase tracking-wide text-fog-100">
                {other.data.nickname}
              </span>
              <Flag country={other.data.country} />
              <LevelBadge level={other.data.level} size={18} />
            </div>
            <div className="flex items-center gap-2 text-[11px] tabular-nums text-fog-400">
              <span className="font-semibold text-ember-400">{other.data.elo === null ? "Calibrando S10" : `${fmt(other.data.elo)} ELO`}</span>
              {otherL.data && (
                <>
                  <span>·</span>
                  <span>WR {pct(otherL.data.winRate)}</span>
                  <span>·</span>
                  <span>K/D {ratio(otherL.data.kd)}</span>
                </>
              )}
            </div>
          </div>
          {onClearOther && (
            <button
              onClick={onClearOther}
              className="rounded-md border border-white/[0.08] bg-white/[0.03] px-2 py-1 text-[11px] text-fog-300 hover:bg-white/[0.08] hover:text-white"
              title="Cambiar rival"
            >
              Cambiar
            </button>
          )}
        </div>
      ) : (
        <Skeleton className="h-12" />
      )}

      {pvp.error && <ErrorBox error={pvp.error} onRetry={() => pvp.reload()} />}

      {!r && pvp.loading && (
        <div className="rounded-lg border border-white/[0.06] bg-[#12151b] px-3 py-4 text-center text-[12px] text-fog-400">
          {t('pvp.analyzing')}
        </div>
      )}

      {r && (
        <>
          <div className="flex items-center justify-between gap-2 text-[11px] text-fog-400">
            <span>
              {r.coverage.complete
                ? `${fmt(r.coverage.scanned)} partidas analizadas`
                : `${fmt(r.coverage.scanned)} partidas (desde ${date(r.coverage.oldest)})`}
            </span>
            <div className="flex items-center gap-1.5">
              {!r.coverage.complete && (
                <button
                  className="rounded border border-white/[0.08] bg-white/[0.04] px-2 py-0.5 text-[11px] text-fog-200 hover:bg-white/[0.08]"
                  disabled={pvp.loading}
                  onClick={() => pvp.reload({ scanOlder: true })}
                >
                  {pvp.loading ? 'Escaneando…' : 'Buscar más atrás'}
                </button>
              )}
              {r.statsLoaded < r.timeline.length && (
                <button
                  className="rounded border border-white/[0.08] bg-white/[0.04] px-2 py-0.5 text-[11px] text-fog-200 hover:bg-white/[0.08]"
                  disabled={pvp.loading}
                  onClick={() => pvp.reload({ loadStats: true })}
                >
                  +Stats ({r.statsLoaded}/{r.timeline.length})
                </button>
              )}
            </div>
          </div>

          {r.shared.count === 0 ? (
            <Empty
              title="Sin partidas juntos ni en contra"
              body={r.coverage.complete ? 'No coincidieron en ninguna partida de FACEIT CS2.' : 'No hay cruces en las partidas escaneadas. Probá "Buscar más atrás".'}
            />
          ) : (
            <>
              <div className="grid grid-cols-3 gap-1.5">
                <div className="rounded-lg border border-white/[0.07] bg-[#13161d] px-2.5 py-2">
                  <div className="text-[10px] font-semibold uppercase tracking-wider text-fog-500">Total cruces</div>
                  <div className="st-num mt-0.5 text-[18px] text-fog-100">{fmt(r.shared.count)}</div>
                  <div className="text-[10px] text-fog-400">{date(r.timeline[0]?.startedAt)}</div>
                </div>
                <div className="rounded-lg border border-white/[0.07] bg-[#13161d] px-2.5 py-2">
                  <div className="text-[10px] font-semibold uppercase tracking-wider text-fog-500">En contra (VS)</div>
                  <div className="st-num mt-0.5 text-[18px] text-ember-400">{fmt(r.asEnemies.count)}</div>
                  <div className="text-[10px] tabular-nums text-fog-300">
                    {r.asEnemies.count > 0 ? `${r.asEnemies.wins}V - ${r.asEnemies.losses}D (${pct(r.asEnemies.winRate)})` : '—'}
                  </div>
                </div>
                <div className="rounded-lg border border-white/[0.07] bg-[#13161d] px-2.5 py-2">
                  <div className="text-[10px] font-semibold uppercase tracking-wider text-fog-500">Mismo equipo</div>
                  <div className="st-num mt-0.5 text-[18px] text-fog-100">{fmt(r.asTeammates.count)}</div>
                  <div className="text-[10px] tabular-nums text-fog-300">
                    {r.asTeammates.count > 0 ? `${r.asTeammates.wins}V - ${r.asTeammates.losses}D (${pct(r.asTeammates.winRate)})` : '—'}
                  </div>
                </div>
              </div>

              {r.asEnemies.count > 0 && (r.meVsAvg.kd !== null || r.otherVsAvg.kd !== null) && me.data && other.data && (
                <div className="flex items-center justify-between rounded-lg border border-white/[0.06] bg-[#12151b] px-3 py-1.5 text-[11px] tabular-nums">
                  <span className="text-fog-400">K/D cuando se enfrentan:</span>
                  <span>
                    <b className="text-fog-100">{me.data.nickname}</b>{' '}
                    <span className="font-semibold text-ember-400">{ratio(r.meVsAvg.kd)}</span>
                    <span className="mx-1.5 text-fog-600">vs</span>
                    <span className="font-semibold text-fog-200">{ratio(r.otherVsAvg.kd)}</span>{' '}
                    <b className="text-fog-300">{other.data.nickname}</b>
                  </span>
                </div>
              )}

              <div className="flex items-center justify-between pt-0.5">
                <span className="text-[11px] font-semibold uppercase tracking-wider text-fog-400">
                  Historial ({timeline.length})
                </span>
                <Segmented
                  value={relFilter}
                  onChange={setRelFilter}
                  options={[
                    { key: 'all', label: 'Todos' },
                    { key: 'enemy', label: 'VS' },
                    { key: 'teammate', label: 'Con' },
                  ]}
                />
              </div>

              <div className="divide-y divide-white/[0.05] overflow-hidden rounded-lg border border-white/[0.07] bg-[#12151b]">
                {timeline.map((x) => (
                  <a
                    key={x.matchId}
                    href={x.faceitUrl}
                    target="_blank"
                    rel="noreferrer"
                    className="flex items-center justify-between gap-2 px-2.5 py-1.5 text-[11px] transition-colors hover:bg-white/[0.04]"
                  >
                    <div className="flex min-w-0 items-center gap-1.5">
                      <span
                        className={cx(
                          'w-9 shrink-0 rounded px-1 py-0.5 text-center text-[9px] font-bold uppercase',
                          x.relation === 'enemy' ? 'bg-ember-500/15 text-ember-300' : 'bg-white/[0.07] text-fog-300',
                        )}
                      >
                        {x.relation === 'enemy' ? 'VS' : 'CON'}
                      </span>
                      <span
                        className={cx(
                          'w-4 shrink-0 text-center font-bold',
                          x.myWin === true ? 'text-win' : x.myWin === false ? 'text-loss' : 'text-fog-500',
                        )}
                      >
                        {x.myWin === true ? 'V' : x.myWin === false ? 'D' : '·'}
                      </span>
                      <span className="truncate font-medium text-fog-100">{x.map ? mapLabel(x.map) : '—'}</span>
                      {x.score && <span className="text-fog-500">{x.score}</span>}
                    </div>
                    <div className="flex shrink-0 items-center gap-2 tabular-nums text-fog-400">
                      {(x.me || x.other) && (
                        <span>
                          <b className="text-fog-200">{ratio(x.me?.kd)}</b>
                          <span className="mx-0.5 text-fog-600">/</span>
                          <span>{ratio(x.other?.kd)}</span>
                        </span>
                      )}
                      <span className="text-[10px] text-fog-500">{date(x.startedAt)}</span>
                    </div>
                  </a>
                ))}
              </div>
            </>
          )}
        </>
      )}
    </div>
  );
}

function CompactStatsView({ query }: { query: string }) {
  const profile = useRpc('player.resolve', query ? { query } : null);
  const id = profile.data?.id;
  const lifetime = useRpc('player.lifetime', id ? { id } : null);
  const recent = useRpc('player.recent', id ? { id, limit: 20 } : null);

  if (profile.error) return <ErrorBox error={profile.error} onRetry={() => profile.reload()} />;
  if (!profile.data)
    return (
      <div className="space-y-2.5">
        <Skeleton className="h-14" />
        <Skeleton className="h-28" />
      </div>
    );

  const p = profile.data;
  const life = lifetime.data;
  const lines = recent.data ?? [];
  const form = formSummary(lines);
  const streak = currentStreak(lines.map((r) => r.win));
  const streakLabel = streak.type ? `${streak.length}${streak.type === 'win' ? t('w') : t('l')}` : '—';

  return (
    <div className="space-y-2.5">
      {/* Compact Header */}
      <div className="flex items-center gap-3 rounded-lg border border-white/[0.07] bg-[#13161d] px-3 py-2.5">
        <Avatar src={p.avatar} name={p.nickname} size={40} />
        <div className="min-w-0 flex-1">
          <div className="flex items-center gap-1.5">
            <span className="truncate font-display text-[17px] font-bold uppercase tracking-wide text-fog-100">{p.nickname}</span>
            <Flag country={p.country} />
          </div>
          <div className="mt-0.5 flex items-center gap-2 text-[11px] text-fog-400">
            {p.region && <span>{p.region}</span>}
            {p.steamNickname && <span>· {p.steamNickname}</span>}
            <button
              onClick={() => openDash(`history/${encodeURIComponent(p.id)}`)}
              className="text-ember-400 hover:underline"
            >
              Historial ↗
            </button>
          </div>
        </div>
        <div className="flex items-center gap-2">
          <LevelBadge level={p.level} unranked={isUnrankedS10(p.level, p.elo, lines)} size={28} />
          <div className="text-right">
            <div className="text-[9px] font-semibold uppercase tracking-wider text-fog-500">
              {isUnrankedS10(p.level, p.elo, lines) ? 'SEASON 10' : 'ELO'}
            </div>
            <div className="st-num text-[15px] leading-none text-ember-400">
              {isUnrankedS10(p.level, p.elo, lines) ? 'SIN RANGO' : fmt(p.elo)}
            </div>
          </div>
        </div>
      </div>

      {/* Season 10 Placement Bar when unranked */}
      {isUnrankedS10(p.level, p.elo, lines) && (() => {
        const played = countSeason10Placements(lines);
        const rem = Math.max(0, SEASON_10_PLACEMENTS - played);
        return (
          <div className="rounded-lg border border-ember-500/25 bg-[#13161d] px-2.5 py-2">
            <div className="mb-1.5 flex items-center justify-between text-[10px]">
              <span className="font-semibold uppercase tracking-wider text-ember-400">
                Calibrando Season 10 · {played}/{SEASON_10_PLACEMENTS}
              </span>
              <span className="text-fog-400">
                {rem > 0 ? `Faltan ${rem} para revelar rango` : 'Listo'}
              </span>
            </div>
            <div className="grid grid-cols-10 gap-1">
              {Array.from({ length: SEASON_10_PLACEMENTS }, (_, idx) => (
                <span
                  key={idx}
                  className={cx(
                    'h-1.5 rounded-sm',
                    idx < played ? 'bg-ember-500 shadow-[0_0_6px_rgba(255,106,31,0.5)]' : 'bg-white/[0.08]',
                  )}
                />
              ))}
            </div>
          </div>
        );
      })()}

      {/* 6 Core KPIs */}
      {lifetime.error ? (
        <ErrorBox error={lifetime.error} onRetry={() => lifetime.reload()} />
      ) : !life ? (
        <Skeleton className="h-28" />
      ) : (
        <div className="grid grid-cols-3 gap-1.5">
          <div className="rounded-lg border border-white/[0.06] bg-[#12151b] px-2.5 py-2">
            <div className="text-[10px] font-semibold uppercase tracking-wider text-fog-500">Partidas</div>
            <div className="st-num mt-0.5 text-[16px] text-fog-100">{fmt(life.matches)}</div>
            <div className="text-[10px] tabular-nums text-fog-400">
              {fmt(life.wins)}V · {fmt(life.losses)}D
            </div>
          </div>

          <div className="rounded-lg border border-white/[0.06] bg-[#12151b] px-2.5 py-2">
            <div className="text-[10px] font-semibold uppercase tracking-wider text-fog-500">Win Rate</div>
            <div className={cx('st-num mt-0.5 text-[16px]', life.winRate !== null && life.winRate >= 50 ? 'text-win' : 'text-fog-100')}>
              {pct(life.winRate)}
            </div>
            <div className="text-[10px] tabular-nums text-fog-400">Últ 20: {pct(form.winRate)}</div>
          </div>

          <div className="rounded-lg border border-white/[0.06] bg-[#12151b] px-2.5 py-2">
            <div className="text-[10px] font-semibold uppercase tracking-wider text-fog-500">K/D</div>
            <div className={cx('st-num mt-0.5 text-[16px]', life.kd !== null && life.kd >= 1 ? 'text-fog-100' : 'text-loss')}>
              {ratio(life.kd)}
            </div>
            <div className="text-[10px] tabular-nums text-fog-400">Últ 20: {ratio(form.kd)}</div>
          </div>

          <div className="rounded-lg border border-white/[0.06] bg-[#12151b] px-2.5 py-2">
            <div className="text-[10px] font-semibold uppercase tracking-wider text-fog-500">ADR</div>
            <div className="st-num mt-0.5 text-[16px] text-fog-100">{fmt(life.adr ?? form.adr, 1)}</div>
            <div className="text-[10px] tabular-nums text-fog-400">Últ 20: {fmt(form.adr, 1)}</div>
          </div>

          <div className="rounded-lg border border-white/[0.06] bg-[#12151b] px-2.5 py-2">
            <div className="text-[10px] font-semibold uppercase tracking-wider text-fog-500">HS%</div>
            <div className="st-num mt-0.5 text-[16px] text-fog-100">{pct(life.hsPercent)}</div>
            <div className="text-[10px] tabular-nums text-fog-400">Últ 20: {pct(form.hsPercent)}</div>
          </div>

          <div className="rounded-lg border border-white/[0.06] bg-[#12151b] px-2.5 py-2">
            <div className="text-[10px] font-semibold uppercase tracking-wider text-fog-500">Racha</div>
            <div
              className={cx(
                'st-num mt-0.5 text-[16px]',
                streak.type === 'win' ? 'text-win' : streak.type === 'loss' ? 'text-loss' : 'text-fog-100',
              )}
            >
              {streakLabel}
            </div>
            <div className="text-[10px] tabular-nums text-fog-400">Máx: {fmt(life.longestWinStreak)}V</div>
          </div>
        </div>
      )}

      {/* Last 20 W/L Strip */}
      {lines.length > 0 && (
        <div className="rounded-lg border border-white/[0.06] bg-[#12151b] px-2.5 py-2">
          <div className="mb-1.5 flex items-center justify-between text-[10px] font-semibold uppercase tracking-wider text-fog-500">
            <span>Últimas {lines.length} partidas</span>
            <span className="tabular-nums text-fog-400">
              {form.wins}V - {form.losses}D
            </span>
          </div>
          <FormStrip results={lines.map((l) => l.win)} />
        </div>
      )}

      {/* Compact Map Table */}
      {life && life.maps.length > 0 && (
        <div className="overflow-hidden rounded-lg border border-white/[0.06] bg-[#12151b]">
          <table className="w-full text-[11px] tabular-nums">
            <thead>
              <tr className="border-b border-white/[0.06] text-[10px] uppercase tracking-wider text-fog-500">
                <th className="px-2.5 py-1.5 text-left font-semibold">Mapa</th>
                <th className="px-2 py-1.5 text-right font-semibold">PJ</th>
                <th className="px-2 py-1.5 text-right font-semibold">WR</th>
                <th className="px-2 py-1.5 text-right font-semibold">K/D</th>
                <th className="px-2.5 py-1.5 text-right font-semibold">ADR</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-white/[0.04]">
              {life.maps.map((m) => (
                <tr key={m.map} className="hover:bg-white/[0.03]">
                  <td className="px-2.5 py-1.5 font-medium text-fog-100">
                    <div className="flex items-center gap-1.5">
                      <MapBadge map={m.map} size="sm" />
                      <span>{mapLabel(m.map)}</span>
                    </div>
                  </td>
                  <td className="px-2 py-1.5 text-right text-fog-300">{fmt(m.matches)}</td>
                  <td className={cx('px-2 py-1.5 text-right font-semibold', m.winRate !== null && (m.winRate >= 50 ? 'text-win' : 'text-loss'))}>
                    {pct(m.winRate)}
                  </td>
                  <td className="px-2 py-1.5 text-right text-fog-200">{ratio(m.kd)}</td>
                  <td className="px-2.5 py-1.5 text-right text-fog-300">{fmt(m.adr, 1)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}

function ProfilePanel({ nickname, myId }: { nickname: string; myId: string }) {
  const [tab, setTab] = useState<'profile' | 'pvp'>('profile');
  const [customTarget, setCustomTarget] = useState<{ id: string; nickname: string } | null>(null);
  const viewed = useRpc('player.resolve', { query: nickname });
  const viewedId = viewed.data?.id;
  const isMe = !!viewedId && viewedId === myId;
  const targetOtherId = isMe ? customTarget?.id : viewedId;

  return (
    <div className="space-y-2.5">
      {myId ? (
        <Segmented
          value={tab}
          onChange={setTab}
          options={[
            { key: 'profile', label: 'Stats' },
            { key: 'pvp', label: isMe ? 'Comparar vs…' : 'VS vos' },
          ]}
        />
      ) : (
        <Notice>{t('panel.linkFirst')}</Notice>
      )}

      {tab === 'profile' || !myId ? (
        <CompactStatsView query={nickname} />
      ) : isMe ? (
        <div className="space-y-2.5">
          {!targetOtherId ? (
            <div className="space-y-2 rounded-lg border border-white/[0.07] bg-[#12151b] p-3">
              <div className="text-[11px] font-semibold text-fog-300">
                Buscá un jugador para ver si jugaron juntos o en contra:
              </div>
              <PlayerSearch
                autoFocus
                inlineList
                placeholder="Nickname o link de FACEIT…"
                onSelect={(res) => {
                  if (res.kind === 'player') setCustomTarget({ id: res.id, nickname: res.nickname });
                }}
              />
            </div>
          ) : (
            <CompactVsView
              meId={myId}
              otherId={targetOtherId}
              onClearOther={() => setCustomTarget(null)}
            />
          )}
        </div>
      ) : targetOtherId ? (
        <CompactVsView meId={myId} otherId={targetOtherId} />
      ) : (
        <Skeleton className="h-24" />
      )}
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
