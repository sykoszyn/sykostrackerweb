import { Fragment, useEffect, useMemo, useState } from 'react';
import type { Faction, HistoryMatch, MatchStatLine } from '@shared/types/faceit';
import { factionOf } from '@shared/utils/analytics';
import { date, duration, fmt, pct, ratio } from '@shared/utils/format';
import { MAP_META } from '@shared/constants';
import { mapLabel } from '@shared/utils/maps';
import { t } from '@shared/i18n';
import { useRpc } from '../hooks/useRpc';
import { Card, Empty, ErrorBox, MapBadge, ResultChip, Segmented, Skeleton, Spinner, cx } from './ui';

const PAGE = 20;

/** Scoreboard of one match: both teams, every player's line. */
export function MatchDetail({ matchId, onOpenPlayer, highlight }: { matchId: string; onOpenPlayer?: (id: string) => void; highlight?: string }) {
  const details = useRpc('match.details', { id: matchId });
  const stats = useRpc('match.stats', { id: matchId });
  if (details.error) return <ErrorBox error={details.error} onRetry={() => details.reload()} />;
  if (!details.data || stats.loading) return <Skeleton className="h-40" />;
  const m = details.data;
  const s = stats.data;
  const factions: Faction[] = ['faction1', 'faction2'];
  return (
    <div className="space-y-2">
      <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-[12px] text-fog-400">
        <span className="font-mono text-fog-500">{m.matchId}</span>
        <span>{date(m.startedAt ?? m.configuredAt, true)}</span>
        <span>{t('match.duration')}: {duration(m.startedAt, m.finishedAt)}</span>
        <span>{t('col.map')}: {mapLabel(s?.map ?? m.map)}</span>
        <span>{t('col.score')}: {s?.score ?? '—'}</span>
        <a className="st-btn-primary !py-0.5 text-[11px]" href={m.faceitUrl} target="_blank" rel="noreferrer">
          {t('viewMatch')}
        </a>
      </div>
      <div className="grid gap-2 lg:grid-cols-2">
        {factions.map((f) => {
          const roster = m.teams[f];
          const ids = new Set(roster.players.map((p) => p.id));
          const team = s?.teams.find((x) => x.players.some((p) => ids.has(p.playerId)));
          const won = m.winner ? m.winner === f : team?.win ?? null;
          return (
            <div key={f} className="rounded-lg border border-white/[0.06]">
              <div className="flex items-center justify-between border-b border-white/[0.05] px-3 py-1.5">
                <span className="font-semibold">{roster.name}</span>
                <span className="flex items-center gap-2">
                  <span className="st-num">{team?.finalScore ?? ''}</span>
                  <ResultChip win={won} />
                </span>
              </div>
              <table className="st-table w-full text-[12px]">
                <thead>
                  <tr>
                    <th>{t('col.player')}</th>
                    <th className="!text-right">K</th>
                    <th className="!text-right">D</th>
                    <th className="!text-right">A</th>
                    <th className="!text-right">K/D</th>
                    <th className="!text-right">ADR</th>
                    <th className="!text-right">HS%</th>
                    <th />
                  </tr>
                </thead>
                <tbody>
                  {roster.players.map((p) => {
                    const ps = team?.players.find((x) => x.playerId === p.id);
                    return (
                      <tr key={p.id} className={cx(p.id === highlight && 'bg-ember-500/[0.07]')}>
                        <td className="max-w-[120px] truncate">{p.nickname}</td>
                        <td className="text-right">{fmt(ps?.kills)}</td>
                        <td className="text-right">{fmt(ps?.deaths)}</td>
                        <td className="text-right">{fmt(ps?.assists)}</td>
                        <td className="text-right">{ratio(ps?.kd)}</td>
                        <td className="text-right">{fmt(ps?.adr, 1)}</td>
                        <td className="text-right">{pct(ps?.hsPercent)}</td>
                        <td className="text-right">
                          {onOpenPlayer && (
                            <button className="text-[11px] text-ember-400 hover:underline" onClick={() => onOpenPlayer(p.id)}>
                              {t('stats')}
                            </button>
                          )}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          );
        })}
      </div>
      {!s && <p className="text-[11px] text-fog-500">{t('match.noStats')}</p>}
    </div>
  );
}

type Sort = 'new' | 'old' | 'kd' | 'adr';

interface DisplayRow {
  matchId: string;
  startedAt: number | null;
  line?: MatchStatLine;
  win: boolean | null;
  teamsLabel: string;
  faceitUrl: string;
}

export function MatchHistory({ playerId, onOpenPlayer }: { playerId: string; onOpenPlayer?: (id: string) => void }) {
  const [offset, setOffset] = useState(0);
  const [open, setOpen] = useState<string | null>(null);
  const [sort, setSort] = useState<Sort>('new');
  const [result, setResult] = useState<'all' | 'win' | 'loss'>('all');
  const [map, setMap] = useState<string>('all');
  const [deepMode, setDeepMode] = useState(false);

  // Reset pagination & deep scan when switching player or map filter
  useEffect(() => {
    setOffset(0);
    setOpen(null);
  }, [playerId, map, result]);

  useEffect(() => {
    setDeepMode(false);
  }, [playerId]);

  const history = useRpc('player.history', { id: playerId, offset, limit: PAGE });
  const stats = useRpc('player.recent', { id: playerId, limit: 100 });
  const deep = useRpc(
    'player.deepStats',
    { id: playerId, maxMatches: 1000 },
    { enabled: deepMode || map !== 'all' },
  );

  const activeLines = deep.data ?? stats.data ?? [];
  const byId = useMemo(() => new Map<string, MatchStatLine>(activeLines.map((l) => [l.matchId, l])), [activeLines]);
  const historyById = useMemo(() => new Map<string, HistoryMatch>((history.data ?? []).map((m) => [m.matchId, m])), [history.data]);

  const { rows, totalFiltered, isDeepFiltered } = useMemo(() => {
    const val = (r: DisplayRow) => (sort === 'kd' ? r.line?.kd : sort === 'adr' ? r.line?.adr : r.startedAt) ?? -1;

    // When filtering by a specific map (or deep history scan is enabled), search across ALL scanned matches (up to 1,000), not just the latest 20/100!
    if (map !== 'all' || deepMode) {
      const allRows: DisplayRow[] = activeLines
        .filter((l) => (map === 'all' || l.map === map) && (result === 'all' || (result === 'win' ? l.win === true : l.win === false)))
        .map((l) => {
          const hm = historyById.get(l.matchId);
          return {
            matchId: l.matchId,
            startedAt: l.finishedAt ?? hm?.startedAt ?? null,
            line: l,
            win: l.win,
            teamsLabel: hm ? `${hm.teams.faction1.name} vs ${hm.teams.faction2.name}` : (l.score ? `CS2 · ${l.score}` : 'FACEIT CS2'),
            faceitUrl: hm?.faceitUrl ?? `https://www.faceit.com/en/cs2/room/${l.matchId}`,
          };
        })
        .sort((a, b) => (sort === 'old' ? val(a) - val(b) : val(b) - val(a)));

      return {
        rows: allRows.slice(offset, offset + PAGE),
        totalFiltered: allRows.length,
        isDeepFiltered: true,
      };
    }

    const list: DisplayRow[] = (history.data ?? []).map((m: HistoryMatch) => {
      const fac = factionOf(m, playerId);
      const line = byId.get(m.matchId);
      return {
        matchId: m.matchId,
        startedAt: m.startedAt,
        line,
        win: m.winner && fac ? m.winner === fac : line?.win ?? null,
        teamsLabel: `${m.teams.faction1.name} vs ${m.teams.faction2.name}`,
        faceitUrl: m.faceitUrl,
      };
    });
    const filtered = list
      .filter((r) => result === 'all' || (result === 'win' ? r.win === true : r.win === false))
      .sort((a, b) => (sort === 'old' ? val(a) - val(b) : val(b) - val(a)));

    return { rows: filtered, totalFiltered: null, isDeepFiltered: false };
  }, [map, deepMode, activeLines, historyById, history.data, byId, playerId, sort, result, offset]);

  const maps = useMemo(() => Object.keys(MAP_META), []);
  const isLoading = isDeepFiltered ? (deep.loading && !deep.data && !stats.data) : (history.loading && !history.data);

  return (
    <Card
      title={t('history.title')}
      pad={false}
      right={
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            className={cx(
              'rounded-lg border px-2.5 py-1 text-[11px] font-semibold transition-colors',
              deepMode || map !== 'all'
                ? 'border-ember-500/40 bg-ember-500/15 text-ember-400'
                : 'border-white/[0.08] bg-white/[0.03] text-fog-300 hover:border-ember-500/30 hover:text-ember-400',
            )}
            onClick={() => setDeepMode((v) => !v)}
            title="Escanea hasta 1.000 partidas históricas para encontrar mapas antiguos"
          >
            {deep.loading ? 'Escaneando historial...' : deepMode || map !== 'all' ? `Historial profundo (${activeLines.length})` : 'Buscar mapas viejos'}
          </button>
          <Segmented
            value={result}
            onChange={setResult}
            options={[
              { key: 'all', label: t('all') },
              { key: 'win', label: t('wins') },
              { key: 'loss', label: t('losses') },
            ]}
          />
          <select className="st-input !w-auto !py-1" value={map} onChange={(e) => setMap(e.target.value)} aria-label={t('history.filterMap')}>
            <option value="all">{t('history.allMaps')}</option>
            {maps.map((m) => (
              <option key={m} value={m}>
                {mapLabel(m)}
              </option>
            ))}
          </select>
          <select className="st-input !w-auto !py-1" value={sort} onChange={(e) => setSort(e.target.value as Sort)} aria-label={t('history.sort')}>
            <option value="new">{t('history.newest')}</option>
            <option value="old">{t('history.oldest')}</option>
            <option value="kd">{t('history.bestKd')}</option>
            <option value="adr">{t('history.bestAdr')}</option>
          </select>
        </div>
      }
    >
      {history.error && !isDeepFiltered ? (
        <div className="p-4">
          <ErrorBox error={history.error} onRetry={() => history.reload()} />
        </div>
      ) : deep.error && isDeepFiltered && !activeLines.length ? (
        <div className="p-4">
          <ErrorBox error={deep.error} onRetry={() => deep.reload()} />
        </div>
      ) : isLoading ? (
        <div className="space-y-2 p-4">
          {Array.from({ length: 6 }, (_, i) => (
            <Skeleton key={i} className="h-10" />
          ))}
        </div>
      ) : !rows.length ? (
        <div className="p-4">
          <Empty
            title={t('history.none')}
            body={
              deep.loading
                ? 'Buscando en todo tu historial de partidas de CS2...'
                : isDeepFiltered
                  ? `No se encontraron partidas en ${mapLabel(map)} dentro de las últimas ${activeLines.length} partidas analizadas.`
                  : offset > 0
                    ? t('history.noMore')
                    : t('history.noMatchFilter')
            }
          />
        </div>
      ) : (
        <div className="st-scroll overflow-x-auto">
          <table className="st-table w-full text-[12px]">
            <thead>
              <tr>
                <th>{t('col.date')}</th>
                <th>{t('col.map')}</th>
                <th>{t('col.result')}</th>
                <th>{t('col.score')}</th>
                <th>{t('col.teams')}</th>
                <th className="!text-right">K-D-A</th>
                <th className="!text-right">K/D</th>
                <th className="!text-right">ADR</th>
                <th className="!text-right">HS%</th>
                <th />
              </tr>
            </thead>
            <tbody>
              {rows.map(({ matchId, startedAt, line, win, teamsLabel, faceitUrl }) => (
                <Fragment key={matchId}>
                  <tr className="cursor-pointer hover:bg-white/[0.02]" onClick={() => setOpen(open === matchId ? null : matchId)}>
                    <td>{date(startedAt, true)}</td>
                    <td>
                      <span className="flex items-center gap-2">
                        <MapBadge map={line?.map ?? null} size="sm" />
                        {line?.map ? mapLabel(line.map) : <span className="text-fog-500">—</span>}
                      </span>
                    </td>
                    <td>
                      <ResultChip win={win} />
                    </td>
                    <td className="st-num">{line?.score ?? '—'}</td>
                    <td className="max-w-[220px] truncate text-fog-400">{teamsLabel}</td>
                    <td className="text-right">{line ? `${fmt(line.kills)}-${fmt(line.deaths)}-${fmt(line.assists)}` : '—'}</td>
                    <td className={cx('text-right', line?.kd != null && (line.kd >= 1 ? 'text-win' : 'text-loss'))}>{ratio(line?.kd)}</td>
                    <td className="text-right">{fmt(line?.adr, 1)}</td>
                    <td className="text-right">{pct(line?.hsPercent)}</td>
                    <td className="text-right">
                      <a className="st-btn-ghost !px-2 !py-0.5 text-[11px]" href={faceitUrl} target="_blank" rel="noreferrer" onClick={(e) => e.stopPropagation()}>
                        {t('viewMatch')}
                      </a>
                    </td>
                  </tr>
                  {open === matchId && (
                    <tr>
                      <td colSpan={10} className="!whitespace-normal bg-ink-950/50 !p-3">
                        <MatchDetail matchId={matchId} onOpenPlayer={onOpenPlayer} highlight={playerId} />
                      </td>
                    </tr>
                  )}
                </Fragment>
              ))}
            </tbody>
          </table>
        </div>
      )}
      <div className="flex items-center justify-between px-4 py-3">
        <p className="text-[11px] text-fog-500">
          {isDeepFiltered && totalFiltered !== null
            ? `${totalFiltered} partida${totalFiltered === 1 ? '' : 's'} encontrada${totalFiltered === 1 ? '' : 's'} (escaneadas ${activeLines.length} partidas)`
            : t('history.hint')}
        </p>
        <div className="flex items-center gap-2">
          {(history.loading || deep.loading) && <Spinner />}
          <button className="st-btn-ghost" disabled={offset === 0} onClick={() => setOffset(Math.max(0, offset - PAGE))}>
            ← {t('prev')}
          </button>
          <span className="st-num text-[12px] text-fog-400">{t('page', { n: offset / PAGE + 1 })}</span>
          <button
            className="st-btn-ghost"
            disabled={isDeepFiltered && totalFiltered !== null ? offset + PAGE >= totalFiltered : (history.data?.length ?? 0) < PAGE}
            onClick={() => setOffset(offset + PAGE)}
          >
            {t('next')} →
          </button>
        </div>
      </div>
    </Card>
  );
}
