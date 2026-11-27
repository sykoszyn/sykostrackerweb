/**
 * "Have I played with/against this player?" — from the user's match history
 * stored locally (crossed swords badge between nickname and level in match room).
 */
import type { HistoryMatch } from '../types/faceit';
import { factionOf } from './analytics';

export interface EncounterMatchSummary {
  matchId: string;
  startedAt: number;
  relation: 'together' | 'rival';
  win: boolean | null;
  faceitUrl: string;
}

export interface EncounterRecord {
  count: number;
  wins: number;
  losses: number;
}

export interface Encounter {
  /** times on the opposite team, and the user's record in those */
  rival: EncounterRecord;
  /** times on the same team, and the user's record in those */
  together: EncounterRecord;
  last: number | null;
  /** most recent shared matches (newest first) so the user can open them directly */
  matches: EncounterMatchSummary[];
}

function factionByNick(m: HistoryMatch, lowerNick: string): 'faction1' | 'faction2' | null {
  if (!lowerNick) return null;
  if (m.teams.faction1.players.some((p) => p.nickname.trim().toLowerCase() === lowerNick)) return 'faction1';
  if (m.teams.faction2.players.some((p) => p.nickname.trim().toLowerCase() === lowerNick)) return 'faction2';
  return null;
}

export function encountersFor(
  history: HistoryMatch[],
  meId: string,
  ids: string[],
  nickToId?: Map<string, string>,
): Record<string, Encounter> {
  const out: Record<string, Encounter> = {};
  const idToLowerNick = new Map<string, string>();
  if (nickToId) {
    for (const [ln, id] of nickToId.entries()) idToLowerNick.set(id, ln);
  }

  for (const id of ids) {
    if (id !== meId) {
      out[id] = {
        rival: { count: 0, wins: 0, losses: 0 },
        together: { count: 0, wins: 0, losses: 0 },
        last: null,
        matches: [],
      };
    }
  }

  const ordered = [...history].sort((a, b) => b.startedAt - a.startedAt);
  const seenMatchesByTarget = new Map<string, Set<string>>();

  for (const m of ordered) {
    const mine = factionOf(m, meId);
    if (!mine) continue;
    for (const id of Object.keys(out)) {
      let theirs = factionOf(m, id);
      if (!theirs) {
        const ln = idToLowerNick.get(id);
        if (ln) theirs = factionByNick(m, ln);
      }
      if (!theirs) continue;

      let seen = seenMatchesByTarget.get(id);
      if (!seen) {
        seen = new Set<string>();
        seenMatchesByTarget.set(id, seen);
      }
      if (seen.has(m.matchId)) continue;
      seen.add(m.matchId);

      const e = out[id];
      e.last = Math.max(e.last ?? 0, m.startedAt);
      const win = m.winner === mine ? true : m.winner ? false : null;
      if (theirs === mine) {
        e.together.count++;
        if (win === true) e.together.wins++;
        else if (win === false) e.together.losses++;
      } else {
        e.rival.count++;
        if (win === true) e.rival.wins++;
        else if (win === false) e.rival.losses++;
      }
      if (e.matches.length < 20) {
        e.matches.push({
          matchId: m.matchId,
          startedAt: m.startedAt,
          relation: theirs === mine ? 'together' : 'rival',
          win,
          faceitUrl: m.faceitUrl || `https://www.faceit.com/es/cs2/room/${encodeURIComponent(m.matchId)}`,
        });
      }
    }
  }
  return out;
}

/** Today's matches (local day) from most-recent-first stat lines. */
export function todaySession<T extends { finishedAt: number | null; win: boolean | null; kills: number | null; deaths: number | null }>(lines: T[], now = Date.now()) {
  const start = new Date(now);
  start.setHours(0, 0, 0, 0);
  const today = lines.filter((l) => l.finishedAt !== null && l.finishedAt >= start.getTime());
  const k = today.reduce((a, l) => a + (l.kills ?? 0), 0);
  const d = today.reduce((a, l) => a + (l.deaths ?? 0), 0);
  return {
    matches: today.length,
    wins: today.filter((l) => l.win === true).length,
    losses: today.filter((l) => l.win === false).length,
    kd: today.length && d ? Math.round((k / d) * 100) / 100 : null,
  };
}
