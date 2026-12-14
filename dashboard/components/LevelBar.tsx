import { levelColor } from '@shared/utils/format';
import { countSeason10Placements, isUnrankedS10, levelProgress, SEASON_10_PLACEMENTS } from '@shared/utils/levels';
import { t } from '@shared/i18n';

/** Smooth progress bar: either Season 10 placement progress (0–10) or level progress inside current ELO band. */
export function LevelBar({
  elo,
  level,
  recentLines,
  className,
}: {
  elo: number | null | undefined;
  level?: number | null;
  recentLines?: { finishedAt: number | null }[];
  className?: string;
}) {
  if (isUnrankedS10(level, elo, recentLines)) {
    const played = countSeason10Placements(recentLines ?? []);
    const remaining = Math.max(0, SEASON_10_PLACEMENTS - played);
    return (
      <div className={className}>
        <div className="grid grid-cols-10 gap-1">
          {Array.from({ length: SEASON_10_PLACEMENTS }, (_, i) => {
            const done = i < played;
            return (
              <span
                key={i}
                className="h-2 rounded-sm transition-all duration-300"
                style={{
                  background: done ? 'linear-gradient(90deg, #ff6a1f, #ff8a47)' : 'rgba(255,255,255,0.08)',
                  boxShadow: done ? '0 0 8px rgba(255,106,31,0.45)' : 'none',
                }}
              />
            );
          })}
        </div>
        <div className="mt-1.5 flex items-center justify-between text-[11px] text-fog-400">
          <span>
            <span className="font-semibold text-ember-400">Season 10</span> ·{' '}
            <b className="text-fog-100">{played}/{SEASON_10_PLACEMENTS}</b> partidas jugadas
          </span>
          <span className="text-fog-500">
            {remaining > 0 ? `Faltan ${remaining} para revelar rango` : 'Calibración completada'}
          </span>
        </div>
      </div>
    );
  }

  const lp = levelProgress(elo);
  if (!lp) return null;
  const c = levelColor(lp.level);
  return (
    <div className={className}>
      <div className="h-2 overflow-hidden rounded-full bg-white/[0.07] p-[1px]">
        <div
          className="h-full rounded-full transition-all duration-500 ease-out"
          style={{
            width: `${Math.max(4, lp.pct)}%`,
            background: `linear-gradient(90deg, ${c}99, ${c})`,
            boxShadow: `0 0 10px ${c}66`,
          }}
        />
      </div>
      <div className="mt-1.5 flex justify-between text-[11px] text-fog-400">
        {lp.toNext !== null ? (
          <>
            <span>
              <b className="text-fog-100">{lp.toNext}</b> {t('level.toNext', { n: lp.nextLevel ?? '' })}
            </span>
            <span className="text-fog-500">{t('level.toDrop', { n: lp.aboveFloor + 1 })}</span>
          </>
        ) : (
          <>
            <span className="font-medium text-ember-300">{t('level.max')}</span>
            <span>
              <b className="text-fog-100">+{lp.aboveFloor}</b> {t('level.above10')}
            </span>
          </>
        )}
      </div>
    </div>
  );
}
