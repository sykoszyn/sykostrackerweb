import { useMemo, useState } from 'react';
import { RESULT_FILTERS, type PeriodKey } from '@shared/constants';
import { t } from '@shared/i18n';
import type { LifetimeStats, PlayerProfile } from '@shared/types/faceit';
import { formSummary } from '@shared/utils/analytics';
import { date, fmt, pct, ratio } from '@shared/utils/format';
import { mapLabel } from '@shared/utils/maps';
import { useRpc } from '../hooks/useRpc';
import { Avatar, Card, Empty, ErrorBox, LevelBadge, MapBadge, Notice, ResultChip, Segmented, Skeleton, SkeletonGrid, Spinner, VersusBar, cx } from './ui';
import { SERIES } from '../charts';

function PlayerSide({
  p,
  life,
  recentKd,
  align,
}: {
  p: PlayerProfile;
  life?: LifetimeStats;
  recentKd: number | null;
  align: 'left' | 'right';
}) {
  const isRight = align === 'right';
  return (
    <div className={cx('flex min-w-0 flex-1 items-center gap-3.5', isRight && 'flex-row-reverse text-right')}>
      <div className="relative shrink-0">
        <Avatar src={p.avatar} name={p.nickname} size={52} />
        <div className={cx('absolute -bottom-1.5', isRight ? '-left-1.5' : '-right-1.5')}>
          <LevelBadge level={p.level} size={22} />
        </div>
      </div>
      <div className="min-w-0 flex-1">
        <div className="truncate font-display text-[22px] font-bold uppercase leading-none tracking-wide text-fog-100">
          {p.nickname}
        </div>
        <div className={cx('mt-1.5 flex flex-wrap items-center gap-2 text-[12px]', isRight && 'justify-end')}>
          <span className="font-display text-[15px] font-bold tabular-nums text-ember-400">{fmt(p.elo)} ELO</span>
          {life && (
            <>
              <span className="text-white/15">•</span>
              <span className="text-fog-400">
                WR <b className="text-fog-100">{pct(life.winRate)}</b>
              </span>
              <span className="text-white/15">•</span>
              <span className="text-fog-400">
                K/D <b className="text-fog-100">{ratio(recentKd ?? life.kd)}</b>
              </span>
            </>
          )}
        </div>
      </div>
    </div>
  );
}

function GeneralCompare({
  me,
  other,
  meL,
  otherL,
  meRecentKd,
  otherRecentKd,
}: {
  me: PlayerProfile;
  other: PlayerProfile;
  meL: LifetimeStats;
  otherL: LifetimeStats;
  meRecentKd: number | null;
  otherRecentKd: number | null;
}) {
  const rows: { label: string; a: number | null; b: number | null; f: (n: number | null) => string }[] = [
    { label: 'ELO', a: me.elo, b: other.elo, f: (n) => fmt(n) },
    { label: t('stat.winRate'), a: meL.winRate, b: otherL.winRate, f: (n) => pct(n) },
    { label: 'K/D Lifetime', a: meL.kd, b: otherL.kd, f: ratio },
    { label: t('stat.kdLast20'), a: meRecentKd, b: otherRecentKd, f: ratio },
    { label: 'ADR', a: meL.adr, b: otherL.adr, f: (n) => fmt(n, 1) },
    { label: 'HS%', a: meL.hsPercent, b: otherL.hsPercent, f: (n) => pct(n) },
    { label: t('stat.matches'), a: meL.matches, b: otherL.matches, f: (n) => fmt(n) },
  ];

  return (
    <div className="divide-y divide-white/[0.05]">
      <div className="grid grid-cols-[1fr_auto_1fr] items-center px-4 py-2.5 text-[11px] font-bold uppercase tracking-wider">
        <span style={{ color: SERIES.you }}>{me.nickname}</span>
        <span className="text-fog-500">Stats Generales</span>
        <span className="text-right" style={{ color: SERIES.them }}>
          {other.nickname}
        </span>
      </div>
      {rows.map((r) => {
        const aBetter = r.a !== null && r.b !== null && r.a > r.b;
        const bBetter = r.a !== null && r.b !== null && r.b > r.a;
        return (
          <div key={r.label} className="grid grid-cols-[80px_1fr_80px] items-center gap-3 px-4 py-2 transition-colors hover:bg-white/[0.02]">
            <span className={cx('st-num text-[14px]', aBetter ? 'font-bold text-fog-100' : 'text-fog-400')}>{r.f(r.a)}</span>
            <div className="space-y-1">
              <div className="text-center text-[11px] font-medium text-fog-400">{r.label}</div>
              <VersusBar a={r.a} b={r.b} />
            </div>
            <span className={cx('st-num text-right text-[14px]', bBetter ? 'font-bold text-fog-100' : 'text-fog-400')}>{r.f(r.b)}</span>
          </div>
        );
      })}
    </div>
  );
}

/** Player vs Player: clean, fast, detailed comparison. */
export function PvpPanel({ meId, otherId, compact }: { meId: string; otherId: string; compact?: boolean }) {
  const [period, setPeriod] = useState<PeriodKey>('all');
  const [relFilter, setRelFilter] = useState<'all' | 'enemy' | 'teammate'>('all');
  const since = useMemo(() => {
    const f = RESULT_FILTERS.find((x) => x.key === period)!;
    return Number.isFinite(f.ms) ? Date.now() - f.ms : undefined;
  }, [period]);

  const me = useRpc('player.resolve', { query: meId });
  const other = useRpc('player.resolve', { query: otherId });
  const meL = useRpc('player.lifetime', { id: meId });
  const otherL = useRpc('player.lifetime', { id: otherId });
  const meR = useRpc('player.recent', { id: meId, limit: 20 });
  const otherR = useRpc('player.recent', { id: otherId, limit: 20 });
  const pvp = useRpc('pvp.analyze', { meId, otherId, since });



  if (meId === otherId) return <Notice>{t('pvp.ownProfile')}</Notice>;

  const err = me.error ?? other.error;
  if (err) return <ErrorBox error={err} />;

  const r = pvp.data;
  const timeline = (r?.timeline ?? []).filter((x) => relFilter === 'all' || x.relation === relFilter);
  const hasH2hStats =
    r &&
    r.asEnemies.count > 0 &&
    (r.meVsAvg.kd !== null || r.otherVsAvg.kd !== null || r.meVsAvg.adr !== null || r.otherVsAvg.adr !== null);

  const eloDiff =
    me.data?.elo !== null && me.data?.elo !== undefined && other.data?.elo !== null && other.data?.elo !== undefined
      ? me.data.elo - other.data.elo
      : null;

  return (
    <div className="space-y-3.5">
      {/* Unified Matchup Header */}
      {me.data && other.data ? (
        <div className="st-card st-glow overflow-hidden p-4">
          <div className="absolute inset-0 st-hatch opacity-30" />
          <div className="relative flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
            <PlayerSide p={me.data} life={meL.data} recentKd={meR.data ? formSummary(meR.data).kd : null} align="left" />

            <div className="flex shrink-0 flex-col items-center justify-center px-2">
              <span className="font-display text-[26px] font-black italic leading-none tracking-tight text-ember-500">VS</span>
              {eloDiff !== null && eloDiff !== 0 && (
                <span
                  className={cx(
                    'mt-1 rounded-full px-2 py-0.5 text-[10px] font-bold tabular-nums',
                    eloDiff > 0 ? 'bg-win/15 text-win' : 'bg-loss/15 text-loss',
                  )}
                >
                  {eloDiff > 0 ? `+${fmt(eloDiff)}` : fmt(eloDiff)} ELO
                </span>
              )}
            </div>

            <PlayerSide p={other.data} life={otherL.data} recentKd={otherR.data ? formSummary(otherR.data).kd : null} align="right" />
          </div>
        </div>
      ) : (
        <Skeleton className="h-[88px]" />
      )}

      {/* Filter + Scan Status Bar */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <Segmented value={period} onChange={setPeriod} options={RESULT_FILTERS.map((f) => ({ key: f.key, label: t(`period.${f.key}`) }))} />

        {r && (
          <div className="flex flex-wrap items-center gap-2 text-[12px]">
            {pvp.loading && <Spinner />}
            <span className="text-fog-400">
              {r.coverage.complete
                ? t('pvp.coverageComplete', { n: fmt(r.coverage.scanned) })
                : `${fmt(r.coverage.scanned)} partidas (${date(r.coverage.oldest)})`}
            </span>
            {!r.coverage.complete && (
              <button className="st-btn-ghost !px-2.5 !py-1 !text-[11px]" disabled={pvp.loading} onClick={() => pvp.reload({ scanOlder: true })}>
                {t('pvp.scanOlder')}
              </button>
            )}
            {r.statsLoaded < r.timeline.length && (
              <button className="st-btn-ghost !px-2.5 !py-1 !text-[11px]" disabled={pvp.loading} onClick={() => pvp.reload({ loadStats: true })}>
                {t('pvp.loadMoreStats', { a: r.statsLoaded, b: r.timeline.length })}
              </button>
            )}
          </div>
        )}
        {!r && pvp.loading && (
          <span className="flex items-center gap-2 text-[12px] text-fog-400">
            <Spinner /> {t('pvp.analyzing')}
          </span>
        )}
      </div>

      {pvp.error && <ErrorBox error={pvp.error} onRetry={() => pvp.reload()} />}

      {r && (
        <>
          {r.shared.count === 0 ? (
            <Empty title={t('pvp.noShared')} body={r.coverage.complete ? t('pvp.noSharedComplete') : t('pvp.noSharedPartial')} />
          ) : (
            <>
              {/* 4 Clean Summary Metrics */}
              <div className={cx('grid gap-2.5', compact ? 'grid-cols-2' : 'grid-cols-2 lg:grid-cols-4')}>
                <div className="st-card px-4 py-3">
                  <div className="st-label">{t('pvp.shared')}</div>
                  <div className="st-num mt-1 text-[26px] leading-none text-fog-100">{fmt(r.shared.count)}</div>
                  <div className="mt-1.5 text-[11px] text-fog-400">{t('pvp.sharedSub')}</div>
                </div>

                <div className="st-card px-4 py-3">
                  <div className="st-label">{t('pvp.teammates')}</div>
                  <div className="mt-1 flex items-baseline gap-2">
                    <span className="st-num text-[26px] leading-none text-fog-100">{fmt(r.asTeammates.count)}</span>
                    {r.asTeammates.winRate !== null && (
                      <span className={cx('text-[12px] font-bold', r.asTeammates.winRate >= 50 ? 'text-win' : 'text-loss')}>
                        {pct(r.asTeammates.winRate)} WR
                      </span>
                    )}
                  </div>
                  <div className="mt-1.5 text-[11px] text-fog-400">{t('wl', { w: r.asTeammates.wins, l: r.asTeammates.losses })}</div>
                </div>

                <div className="st-card px-4 py-3">
                  <div className="st-label">{t('pvp.rivals')}</div>
                  <div className="st-num mt-1 text-[26px] leading-none text-ember-400">{fmt(r.asEnemies.count)}</div>
                  <div className="mt-1.5 text-[11px] text-fog-400">{t('wl', { w: r.asEnemies.wins, l: r.asEnemies.losses })}</div>
                </div>

                <div className="st-card px-4 py-3">
                  <div className="st-label">{t('pvp.h2h')}</div>
                  <div
                    className={cx(
                      'st-num mt-1 text-[26px] leading-none',
                      r.asEnemies.winRate === null ? 'text-fog-500' : r.asEnemies.winRate >= 50 ? 'text-win' : 'text-loss',
                    )}
                  >
                    {r.asEnemies.count > 0 ? pct(r.asEnemies.winRate) : '—'}
                  </div>
                  <div className="mt-1.5 text-[11px] text-fog-400">
                    {r.asEnemies.count > 0 ? t('pvp.h2hSub') : 'Sin enfrentamientos directos'}
                  </div>
                </div>
              </div>

              {/* Head to Head Rival Stats — only shown when stats exist */}
              {hasH2hStats && (
                <Card title={t('pvp.headToHead')}>
                  <div className="grid grid-cols-3 gap-3 text-center">
                    {(
                      [
                        ['K/D', r.meVsAvg.kd, r.otherVsAvg.kd, ratio],
                        ['ADR', r.meVsAvg.adr, r.otherVsAvg.adr, (n: number | null) => fmt(n, 1)],
                        ['HS%', r.meVsAvg.hsPercent, r.otherVsAvg.hsPercent, (n: number | null) => pct(n)],
                      ] as const
                    ).map(([label, a, b, f]) => (
                      <div key={label} className="rounded-xl border border-white/[0.05] bg-white/[0.02] p-3">
                        <div className="st-label">{label}</div>
                        <div className="mt-1.5 flex items-baseline justify-center gap-2">
                          <span className="st-num text-[21px]" style={{ color: SERIES.you }}>
                            {f(a)}
                          </span>
                          <span className="text-[11px] text-fog-500">vs</span>
                          <span className="st-num text-[21px]" style={{ color: SERIES.them }}>
                            {f(b)}
                          </span>
                        </div>
                        <div className="mt-2">
                          <VersusBar a={a} b={b} />
                        </div>
                      </div>
                    ))}
                  </div>
                </Card>
              )}

              {/* Maps + Shared Match Timeline */}
              <div className={cx('grid grid-cols-[minmax(0,1fr)] gap-3', !compact && 'lg:grid-cols-[minmax(0,0.9fr)_minmax(0,1.7fr)]')}>
                <Card title={t('maps')}>
                  {r.maps.length ? (
                    <ul className="divide-y divide-white/[0.05]">
                      {r.maps.map((m) => {
                        const totalMap = m.enemy + m.teammate;
                        return (
                          <li key={m.map} className="flex items-center gap-3 py-2 first:pt-0 last:pb-0">
                            <MapBadge map={m.map} size="sm" />
                            <div className="min-w-0 flex-1">
                              <div className="truncate font-medium text-fog-100">{mapLabel(m.map)}</div>
                              <div className="text-[11px] text-fog-500">
                                {totalMap} {totalMap === 1 ? 'partida' : 'partidas'}
                              </div>
                            </div>
                            <div className="text-right text-[11px] tabular-nums">
                              {m.teammate > 0 && <div className="text-fog-300">{m.teammate} con</div>}
                              {m.enemy > 0 && (
                                <div className="font-semibold text-ember-400">
                                  {m.enemy} vs ({m.enemyWins}V-{m.enemyLosses}D)
                                </div>
                              )}
                            </div>
                          </li>
                        );
                      })}
                    </ul>
                  ) : (
                    <p className="text-[12px] text-fog-500">{t('pvp.mapsNeedStats')}</p>
                  )}

                  <div className="mt-3 space-y-1 border-t border-white/[0.06] pt-3 text-[11px] text-fog-400">
                    <div className="flex justify-between">
                      <span>{t('pvp.lastTogether')}:</span>
                      <span className="font-medium text-fog-100">{date(r.lastTogether)}</span>
                    </div>
                    <div className="flex justify-between">
                      <span>{t('pvp.lastFaced')}:</span>
                      <span className="font-medium text-fog-100">{date(r.lastFaced)}</span>
                    </div>
                  </div>
                </Card>

                <Card
                  title={`${t('pvp.timeline')} (${timeline.length})`}
                  pad={false}
                  right={
                    <Segmented
                      value={relFilter}
                      onChange={setRelFilter}
                      options={[
                        { key: 'all', label: t('all') },
                        { key: 'enemy', label: t('pvp.rivals') },
                        { key: 'teammate', label: t('pvp.teammates') },
                      ]}
                    />
                  }
                >
                  <div className="st-scroll max-h-[380px] overflow-auto">
                    <table className="st-table w-full text-[12px]">
                      <thead className="sticky top-0 z-10 bg-ink-900">
                        <tr>
                          <th>{t('col.date')}</th>
                          <th>{t('col.role')}</th>
                          <th>{t('col.map')}</th>
                          <th>{t('col.result')}</th>
                          <th className="!text-right">{t('col.myKd')}</th>
                          <th className="!text-right">{t('col.theirKd')}</th>
                          <th />
                        </tr>
                      </thead>
                      <tbody>
                        {timeline.map((x) => (
                          <tr key={x.matchId}>
                            <td className="text-fog-300">{date(x.startedAt)}</td>
                            <td>
                              <span
                                className={cx(
                                  'rounded px-1.5 py-0.5 text-[10px] font-bold uppercase tracking-wide',
                                  x.relation === 'enemy' ? 'bg-ember-500/15 text-ember-300' : 'bg-white/[0.06] text-fog-300',
                                )}
                              >
                                {x.relation === 'enemy' ? t('rival') : t('teammate')}
                              </span>
                            </td>
                            <td className="font-medium text-fog-100">{x.map ? mapLabel(x.map) : '—'}</td>
                            <td>
                              <span className="flex items-center gap-1.5">
                                <ResultChip win={x.myWin} />
                                <span className="text-fog-400">{x.score ?? ''}</span>
                              </span>
                            </td>
                            <td className={cx('text-right font-semibold', x.me && x.me.kd >= 1 ? 'text-fog-100' : 'text-fog-400')}>
                              {ratio(x.me?.kd)}
                            </td>
                            <td className={cx('text-right font-semibold', x.other && x.other.kd >= 1 ? 'text-fog-100' : 'text-fog-400')}>
                              {ratio(x.other?.kd)}
                            </td>
                            <td className="text-right">
                              <a className="st-btn-ghost !px-2 !py-0.5 text-[11px]" href={x.faceitUrl} target="_blank" rel="noreferrer">
                                ↗
                              </a>
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </Card>
              </div>
            </>
          )}
        </>
      )}
      {!r && !pvp.error && <SkeletonGrid n={4} />}

      {/* Clean General Stat-by-Stat Comparison */}
      {me.data && other.data && meL.data && otherL.data && (
        <Card title={t('pvp.profiles')} pad={false}>
          <GeneralCompare
            me={me.data}
            other={other.data}
            meL={meL.data}
            otherL={otherL.data}
            meRecentKd={meR.data ? formSummary(meR.data).kd : null}
            otherRecentKd={otherR.data ? formSummary(otherR.data).kd : null}
          />
        </Card>
      )}
    </div>
  );
}
