/**
 * FACEIT CS2 skill levels by ELO & Season 10 placement calibration helpers.
 */
export const LEVELS: { level: number; min: number; max: number | null }[] = [
  { level: 1, min: 100, max: 500 },
  { level: 2, min: 501, max: 750 },
  { level: 3, min: 751, max: 900 },
  { level: 4, min: 901, max: 1050 },
  { level: 5, min: 1051, max: 1200 },
  { level: 6, min: 1201, max: 1350 },
  { level: 7, min: 1351, max: 1530 },
  { level: 8, min: 1531, max: 1750 },
  { level: 9, min: 1751, max: 2000 },
  { level: 10, min: 2001, max: null },
];

/** FACEIT CS2 Season 10 start timestamp (Dec 9, 2026 12:00 UTC / 13:00 CET / 09:00 ART). */
export const SEASON_10_START_MS = Date.UTC(2026, 11, 9, 12, 0, 0);
export const SEASON_10_PLACEMENTS = 10;

export function countSeason10Placements(lines: { finishedAt: number | null }[]): number {
  let count = 0;
  for (const l of lines) {
    if (l.finishedAt !== null && l.finishedAt >= SEASON_10_START_MS) count++;
  }
  return Math.min(SEASON_10_PLACEMENTS, count);
}

/**
 * Returns true when the player is calibrating Season 10 placements:
 * - Either FACEIT API hides level/elo, OR
 * - Recent match history shows fewer than 10 matches played since Season 10 started.
 */
export function isUnrankedS10(
  level: number | null | undefined,
  elo?: number | null,
  recentLines?: { finishedAt: number | null }[],
): boolean {
  const validLevel = typeof level === 'number' && Number.isFinite(level) && level >= 1 && level <= 10;
  if (!validLevel) return true;
  if (elo !== undefined) {
    const validElo = typeof elo === 'number' && Number.isFinite(elo) && elo >= 100;
    if (!validElo) return true;
  }
  if (recentLines !== undefined) {
    return countSeason10Placements(recentLines) < SEASON_10_PLACEMENTS;
  }
  return false;
}

export interface LevelProgress {
  level: number;
  /** ELO needed to reach the next level; null at level 10. */
  toNext: number | null;
  /** ELO that would drop you a level (distance to the current level's floor). */
  aboveFloor: number;
  /** 0–100 progress inside the current level; 100 at level 10. */
  pct: number;
  nextLevel: number | null;
}

export function levelProgress(elo: number | null | undefined): LevelProgress | null {
  if (elo === null || elo === undefined || !Number.isFinite(elo) || elo < 100) return null;
  const band = [...LEVELS].reverse().find((l) => elo >= l.min) ?? LEVELS[0];
  if (band.max === null) return { level: band.level, toNext: null, aboveFloor: elo - band.min, pct: 100, nextLevel: null };
  const span = band.max - band.min + 1;
  return {
    level: band.level,
    toNext: band.max + 1 - elo,
    aboveFloor: elo - band.min,
    pct: Math.max(0, Math.min(100, Math.round(((elo - band.min) / span) * 100))),
    nextLevel: band.level + 1,
  };
}
