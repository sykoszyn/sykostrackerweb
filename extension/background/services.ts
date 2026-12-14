/**
 * Higher-level background services built on FaceitClient:
 *  - Player vs Player analysis (fast progressive history scan + per-match stats)
 *  - Lobby analysis (10 players: profile + lifetime + last 20 matches)
 */
import type { LobbyPlayer, LobbyTeam, PvpResult } from '@shared/types/analytics';
import type { Faction, MatchStats } from '@shared/types/faceit';
import type { Settings } from '@shared/types/settings';
import { computePvp, findSharedMatches } from '@shared/utils/analytics';
import { encountersFor } from '@shared/utils/encounters';
import { idb, peekCached } from './db';
import type { FaceitClient } from './faceit-client';
import { coverageOf, EMPTY_HISTORY, scanHistory, type StoredHistory } from './history-scan';

const scanLocks = new Map<string, Promise<StoredHistory>>();

export async function scanPlayerHistory(
  client: FaceitClient,
  playerId: string,
  settings: Settings,
  older: boolean,
  pageLimitOverride?: number,
) {
  const running = scanLocks.get(playerId);
  if (running) return running;
  const job = (async () => {
    const stored = (await idb.get<StoredHistory>('history', playerId).catch(() => undefined)) ?? EMPTY_HISTORY;
    const stale = !stored.updatedAt || Date.now() - stored.updatedAt > 20_000;
    const maxPages = pageLimitOverride ?? Math.max(1, Math.min(30, settings.pvpPagesPerScan));
    const next = await scanHistory(stored, (o) => client.historyPage(playerId, o), {
      maxPages,
      older,
      refreshNewer: stale,
    });
    await idb.put('history', playerId, next);
    return next;
  })().finally(() => scanLocks.delete(playerId));
  scanLocks.set(playerId, job);
  return job;
}

export async function analyzePvp(
  client: FaceitClient,
  settings: Settings,
  p: { meId: string; otherId: string; since?: number; scanOlder?: boolean; loadStats?: boolean },
): Promise<PvpResult> {
  if (p.meId === p.otherId) throw new Error('No puedes compararte contigo mismo.');

  const history = await scanPlayerHistory(client, p.meId, settings, !!p.scanOlder);
  const shared = findSharedMatches(history.matches, p.meId, p.otherId).sort((a, b) => b.match.startedAt - a.match.startedAt);

  const statsById: Record<string, MatchStats | undefined> = {};
  let budget = p.loadStats === false ? 0 : Math.max(0, settings.pvpStatsPerScan);
  const toFetch: string[] = [];
  for (const s of shared) {
    const id = s.match.matchId;
    const hit = await peekCached<MatchStats | null>(`mstats:${id}`);
    if (hit) statsById[id] = hit;
    else if (hit === undefined && budget > 0 && s.match.status === 'finished') {
      toFetch.push(id);
      budget--;
    }
  }
  const fetched = await Promise.allSettled(toFetch.map((id) => client.matchStats(id)));
  fetched.forEach((r, i) => {
    if (r.status === 'fulfilled' && r.value) statsById[toFetch[i]] = r.value;
  });

  return computePvp({
    meId: p.meId,
    otherId: p.otherId,
    history: history.matches,
    coverage: coverageOf(history),
    statsById,
    since: p.since,
  });
}

const THIRTY_DAYS_MS = 30 * 86400_000;

export async function analyzeLobby(client: FaceitClient, matchId: string, force = false) {
  const match = await client.match(matchId, force);
  const cutoff30d = Date.now() - THIRTY_DAYS_MS;
  const factions: Faction[] = ['faction1', 'faction2'];
  const teams: LobbyTeam[] = await Promise.all(
    factions.map(async (f) => ({
      faction: f,
      name: match.teams[f].name,
      players: await Promise.all(
        match.teams[f].players.map(async (rp): Promise<LobbyPlayer> => {
          const [profile, lifetime, recent100] = await Promise.allSettled([
            client.resolvePlayer(rp.id, false),
            client.lifetime(rp.id, false),
            client.recentStats(rp.id, 100, false),
          ]);
          const lines = recent100.status === 'fulfilled' ? recent100.value : [];
          const recent30d = lines.filter((l) => l.finishedAt !== null && l.finishedAt >= cutoff30d);
          const firstErr = [profile, lifetime, recent100].find((r) => r.status === 'rejected') as PromiseRejectedResult | undefined;
          return {
            rosterId: rp.id,
            rosterNickname: rp.nickname,
            rosterAvatar: rp.avatar,
            rosterLevel: rp.level,
            profile: profile.status === 'fulfilled' ? profile.value : null,
            lifetime: lifetime.status === 'fulfilled' ? lifetime.value : null,
            recent: lines.slice(0, 20),
            recent30d,
            error: firstErr ? String(firstErr.reason?.message ?? firstErr.reason) : null,
          };
        }),
      ),
    })),
  );
  return { match, teams };
}

export async function lobbyEncounters(client: FaceitClient, settings: Settings, matchId: string) {
  let meId = settings.myPlayerId;
  if (!meId && settings.myNickname) {
    try {
      const me = await client.resolvePlayer(settings.myNickname, false);
      meId = me.id;
    } catch {
      /* ignore */
    }
  }
  const match = await client.match(matchId);
  const roster = [...match.teams.faction1.players, ...match.teams.faction2.players];
  const ids = roster.map((p) => p.id);
  const nickToId = new Map<string, string>();
  for (const p of roster) {
    if (p.nickname) nickToId.set(p.nickname.trim().toLowerCase(), p.id);
  }
  if (!meId) return { byId: {}, coverage: coverageOf(EMPTY_HISTORY) };

  // Fast initial pass: scan at most 2 pages (latest 200 matches) so the badge resolves immediately
  const history = await scanPlayerHistory(client, meId, settings, false, 2);

  // If history is still shallow (< 800 matches and not complete), continue deeper scan in background
  if (!history.complete && history.matches.length < 800) {
    void scanPlayerHistory(client, meId, settings, true, 5).catch(() => undefined);
  }

  const past = history.matches.filter((m) => m.matchId !== matchId);
  return { byId: encountersFor(past, meId, ids, nickToId), coverage: coverageOf(history) };
}
