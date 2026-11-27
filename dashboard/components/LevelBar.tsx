import { levelColor } from '@shared/utils/format';
import { levelProgress } from '@shared/utils/levels';
import { t } from '@shared/i18n';

/** Smooth progress bar: how far the player is inside their FACEIT level. */
export function LevelBar({ elo, className }: { elo: number | null | undefined; className?: string }) {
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
