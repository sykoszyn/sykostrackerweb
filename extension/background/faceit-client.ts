/**
 * FACEIT Data API v4 endpoints used by SykosTracker (all read-only GET):
 *
 *   GET /players?nickname=&game=cs2           resolve nickname → player
 *   GET /players/{id}                         profile, ELO, level
 *   GET /players/{id}/stats/cs2               lifetime + per-map segments
 *   GET /players/{id}/games/cs2/stats         per-match stat lines (limit ≤ 100)
 *   GET /players/{id}/history?game=cs2        match list with rosters (limit ≤ 100)
 *   GET /matches/{id}                         match room: teams, veto, status
 *   GET /matches/{id}/stats                   scoreboard of a finished match
 *   GET /search/players?nickname=&game=cs2    fuzzy player search
 *
 * Every call goes through the read-through cache (`cached`) and the global
 * rate limiter (inside `faceitGet`).
 */
import { GAME_ID, HISTORY_EPOCH_SECONDS, MATCH_STATS_PAGE_SIZE, TTL } from '@shared/constants';
import type { EloSnapshot, HistoryMatch, LifetimeStats, MatchDetails, MatchStatLine, MatchStats, PlayerProfile, PlayerRankings, SearchHit } from '@shared/types/faceit';
import type { Settings } from '@shared/types/settings';
import {
  parseHistoryItem,
  parseLifetime,
  parseMatch,
  parseMatchStatLine,
  parseMatchStats,
  parsePlayer,
  parseSearchHit,
} from '@shared/utils/parse';
import { MATCH_ID_RE } from '@shared/utils/faceit-url';
import { cached, idb } from './db';
import { faceitGet } from './transport';
import { HttpError } from './rate-limiter';
import { t } from '@shared/i18n';

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const FINISHED = new Set(['FINISHED', 'CANCELLED']);

export class FaceitClient {
  constructor(private settings: () => Promise<Settings>) {}

  private async get<T>(path: string, query?: Record<string, string | number | undefined>) {
    return faceitGet<T>(await this.settings(), path, query);
  }

  async resolvePlayer(query: string, force = false): Promise<PlayerProfile> {
    const q = query.trim();
    const isId = UUID_RE.test(q);
    const key = isId ? `player:${q}` : `player:nick:${q.toLowerCase()}`;
    const profile = await cached(key, { ttl: TTL.profile, swrMs: 12 * 3600_000, force }, async () =>
      parsePlayer(isId ? await this.get(`/players/${q}`) : await this.get('/players', { nickname: q, game: GAME_ID })),
    );
    void this.recordElo(profile);
    return profile;
  }

  async search(query: string): Promise<SearchHit[]> {
    const q = query.trim();
    return cached(`search:${q.toLowerCase()}`, { ttl: TTL.search }, async () => {
      const raw = await this.get<{ items?: unknown[] }>('/search/players', { nickname: q, game: GAME_ID, limit: 10 });
      return (raw.items ?? []).map((i) => parseSearchHit(i as any)).filter((h) => h.id);
    });
  }

  lifetime(id: string, force = false): Promise<LifetimeStats> {
    return cached(`lifetime:${id}`, { ttl: TTL.lifetime, swrMs: 24 * 3600_000, force }, async () => {
      try {
        return parseLifetime(await this.get(`/players/${id}/stats/${GAME_ID}`));
      } catch (e) {
        // Players with no CS2 matches get a 404 here — that is "no data", not an error.
        if (e instanceof HttpError && e.status === 404) return parseLifetime({ player_id: id });
        throw e;
      }
    });
  }

  /** Last `limit` (≤100) match stat lines, most recent first. */
  recentStats(id: string, limit = 20, force = false): Promise<MatchStatLine[]> {
    const lim = Math.max(1, Math.min(MATCH_STATS_PAGE_SIZE, limit));
    return cached(`recent:${id}:${lim}`, { ttl: TTL.recentStats, swrMs: 12 * 3600_000, force }, async () => {
      try {
        const raw = await this.get<{ items?: unknown[] }>(`/players/${id}/games/${GAME_ID}/stats`, { offset: 0, limit: lim });
        return (raw.items ?? [])
          .map((i) => parseMatchStatLine(i as any))
          .filter((l): l is MatchStatLine => !!l)
          .sort((a, b) => (b.finishedAt ?? 0) - (a.finishedAt ?? 0));
      } catch (e) {
        if (e instanceof HttpError && e.status === 404) return [];
        throw e;
      }
    });
  }

  /** Paginated deep scan across full CS2 history (up to `maxMatches`), falling back to /history + /matches/{id}/stats past FACEIT's 300-item /games/cs2/stats cap. */
  async deepStats(id: string, maxMatches = 1000, force = false): Promise<MatchStatLine[]> {
    const cap = Math.max(100, Math.min(2000, maxMatches));
    return cached(`deepstats:v2:${id}:${cap}`, { ttl: TTL.lifetime, swrMs: 24 * 3600_000, force }, async () => {
      const all: MatchStatLine[] = [];
      const seen = new Set<string>();

      // 1. Fast bulk fetch via /games/cs2/stats (FACEIT caps this endpoint around ~300 items)
      for (let offset = 0; offset < cap; offset += MATCH_STATS_PAGE_SIZE) {
        let items: unknown[] = [];
        try {
          const raw = await this.get<{ items?: unknown[] }>(`/players/${id}/games/${GAME_ID}/stats`, {
            offset,
            limit: MATCH_STATS_PAGE_SIZE,
          });
          items = raw.items ?? [];
        } catch (e) {
          if (e instanceof HttpError && e.status === 404) break;
          if (all.length > 0) break;
          throw e;
        }
        for (const item of items) {
          const line = parseMatchStatLine(item as any);
          if (line && !seen.has(line.matchId)) {
            seen.add(line.matchId);
            all.push(line);
          }
        }
        if (items.length < MATCH_STATS_PAGE_SIZE) break;
      }

      // 2. If FACEIT capped /games/cs2/stats early (e.g. at 300), walk /history up to `cap` and hydrate missing matches from /matches/{id}/stats
      if (all.length < cap) {
        const extraMatches: HistoryMatch[] = [];
        for (let offset = 0; offset < cap; offset += 100) {
          let page: HistoryMatch[] = [];
          try {
            page = await this.historyPage(id, { offset, limit: 100, force });
          } catch {
            break;
          }
          for (const hm of page) {
            if (!seen.has(hm.matchId)) {
              seen.add(hm.matchId);
              extraMatches.push(hm);
            }
          }
          if (page.length < 100) break;
        }

        // Hydrate older matches in small batches so we don't burst rate limits
        const batchSize = 6;
        for (let i = 0; i < extraMatches.length; i += batchSize) {
          const batch = extraMatches.slice(i, i + batchSize);
          const settled = await Promise.allSettled(
            batch.map(async (hm): Promise<MatchStatLine | null> => {
              const ms = await this.matchStats(hm.matchId);
              if (!ms || !ms.map) return null;
              for (const team of ms.teams) {
                const ps = team.players.find((p) => p.playerId === id);
                if (ps) {
                  return {
                    matchId: hm.matchId,
                    map: ms.map,
                    score: ms.score,
                    win: team.win,
                    kills: ps.kills,
                    deaths: ps.deaths,
                    assists: ps.assists,
                    kd: ps.kd,
                    kr: ps.kr,
                    adr: ps.adr,
                    hsPercent: ps.hsPercent,
                    mvps: ps.mvps,
                    tripleKills: ps.tripleKills,
                    quadroKills: ps.quadroKills,
                    pentaKills: ps.pentaKills,
                    finishedAt: hm.finishedAt ?? hm.startedAt,
                  };
                }
              }
              return null;
            }),
          );
          for (const res of settled) {
            if (res.status === 'fulfilled' && res.value) {
              all.push(res.value);
            }
          }
        }
      }

      return all.sort((a, b) => (b.finishedAt ?? 0) - (a.finishedAt ?? 0));
    });
  }

  /** One page of match history. `to`/`from` are unix seconds. */
  async historyPage(id: string, opts: { offset?: number; limit?: number; from?: number; to?: number; force?: boolean }): Promise<HistoryMatch[]> {
    const q = {
      game: GAME_ID,
      offset: opts.offset ?? 0,
      limit: Math.min(100, opts.limit ?? 100),
      from: opts.from ?? HISTORY_EPOCH_SECONDS,
      to: opts.to,
    };
    const isLatestWindow = q.offset <= 200 && !q.to;
    const ttl = isLatestWindow ? 15_000 : TTL.historyPage;
    return cached(
      `history:${id}:${q.offset}:${q.limit}:${q.from}:${q.to ?? ''}`,
      { ttl, force: opts.force },
      async () => {
        const raw = await this.get<{ items?: unknown[] }>(`/players/${id}/history`, q);
        return (raw.items ?? []).map((i) => parseHistoryItem(i as any)).filter((m): m is HistoryMatch => !!m);
      },
    );
  }

  match(id: string, force = false): Promise<MatchDetails> {
    if (!MATCH_ID_RE.test(id)) throw new Error(t('err.badMatchId'));
    return cached(
      `match:${id}`,
      { ttl: TTL.matchLive, force, ttlFor: (m: MatchDetails) => (FINISHED.has(m.status) ? TTL.matchFinished : TTL.matchLive) },
      async () => parseMatch(await this.get(`/matches/${id}`)),
    );
  }

  /** Scoreboard; `null` when the match has no stats (not played / cancelled). */
  matchStats(id: string): Promise<MatchStats | null> {
    return cached(
      `mstats:${id}`,
      { ttl: TTL.matchFinished, ttlFor: (v) => (v ? TTL.matchFinished : TTL.matchLive * 15) },
      async () => {
        try {
          return parseMatchStats(await this.get(`/matches/${id}/stats`), id);
        } catch (e) {
          if (e instanceof HttpError && e.status === 404) return null;
          throw e;
        }
      },
    );
  }


  async rankings(id: string, region?: string | null, country?: string | null): Promise<PlayerRankings> {
    const reg = (region || 'SA').toUpperCase();
    const ctyLower = country ? country.trim().toLowerCase() : null;
    const cty = ctyLower ? ctyLower.toUpperCase() : null;
    return cached(`rankings:v2:${id}:${reg}:${ctyLower ?? ''}`, { ttl: 10 * 60_000, swrMs: 3 * 3600_000 }, async () => {
      const [regRes, ctyRes, cutoffRes] = await Promise.allSettled([
        this.get<{ position?: number }>(
          `/rankings/games/${GAME_ID}/regions/${encodeURIComponent(reg)}/players/${encodeURIComponent(id)}`,
          { limit: 1 },
        ),
        ctyLower
          ? this.get<{ position?: number }>(
              `/rankings/games/${GAME_ID}/regions/${encodeURIComponent(reg)}/players/${encodeURIComponent(id)}`,
              { country: ctyLower, limit: 1 },
            )
          : Promise.resolve(null),
        this.get<{ items?: { faceit_elo?: number }[] }>(
          `/rankings/games/${GAME_ID}/regions/${encodeURIComponent(reg)}`,
          { offset: 999, limit: 1 },
        ),
      ]);

      let regionPosition: number | null = null;
      if (regRes.status === 'fulfilled' && regRes.value && typeof regRes.value.position === 'number' && regRes.value.position > 0) {
        regionPosition = regRes.value.position;
      }

      let countryPosition: number | null = null;
      if (ctyRes.status === 'fulfilled' && ctyRes.value && typeof ctyRes.value.position === 'number' && ctyRes.value.position > 0) {
        countryPosition = ctyRes.value.position;
      }

      let challengerCutoffElo: number | null = null;
      if (cutoffRes.status === 'fulfilled' && cutoffRes.value && Array.isArray(cutoffRes.value.items)) {
        const lastChallenger = cutoffRes.value.items[0];
        if (lastChallenger && typeof lastChallenger.faceit_elo === 'number' && lastChallenger.faceit_elo > 2000) {
          challengerCutoffElo = lastChallenger.faceit_elo + 1;
        }
      }

      return {
        region: reg,
        regionPosition,
        country: cty,
        countryPosition,
        challengerCutoffElo,
      };
    });
  }


  /** Real ELO delta from FACEIT's public stats/v1 endpoint (fetched from background service worker, bypassing page CORS). */
  async lastEloDelta(id: string, currentElo?: number | null): Promise<number | null> {
    const pid = encodeURIComponent(id);
    const urls = [
      `https://api.faceit.com/stats/v1/stats/time/users/${pid}/games/${GAME_ID}?size=6`,
      `https://www.faceit.com/api/stats/v1/stats/time/users/${pid}/games/${GAME_ID}?size=6`,
    ];
    for (const url of urls) {
      try {
        const res = await fetch(url, { headers: { Accept: 'application/json' } });
        if (!res.ok) continue;
        const json = await res.json();
        const rows: any[] = Array.isArray(json)
          ? json
          : Array.isArray(json?.payload?.items)
            ? json.payload.items
            : Array.isArray(json?.items)
              ? json.items
              : Array.isArray(json?.payload)
                ? json.payload
                : [];
        if (!rows.length) continue;
        const entries = rows
          .map((r) => {
            const rawDelta = r?.elo_delta ?? r?.eloDelta ?? r?.elo_diff ?? r?.eloDiff ?? r?.stats?.elo_delta;
            const d = typeof rawDelta === 'number' ? rawDelta : typeof rawDelta === 'string' ? Number(rawDelta) : NaN;
            const rawElo = r?.elo ?? r?.faceit_elo ?? r?.new_elo ?? r?.stats?.elo;
            const e = typeof rawElo === 'number' ? rawElo : typeof rawElo === 'string' ? Number(rawElo) : NaN;
            return {
              elo: Number.isFinite(e) && e >= 100 && e <= 6000 ? e : null,
              delta: Number.isFinite(d) && d !== 0 && Math.abs(d) <= 150 ? d : null,
            };
          })
          .filter((x) => x.elo !== null || x.delta !== null);
        if (!entries.length) continue;
        if (entries[0].delta !== null) return entries[0].delta;
        if (entries.length >= 2 && entries[0].elo !== null && entries[1].elo !== null) {
          const diff = entries[0].elo - entries[1].elo;
          if (diff !== 0 && Math.abs(diff) <= 150) return diff;
        }
        if (typeof currentElo === 'number' && Number.isFinite(currentElo) && entries[0].elo !== null) {
          const diff = currentElo - entries[0].elo;
          if (diff !== 0 && Math.abs(diff) <= 150) return diff;
        }
      } catch {
        /* try next */
      }
    }
    return null;
  }

  // ───────── ELO evolution ─────────
  // The Data API exposes only the CURRENT ELO, not per-match ELO. SykosTracker
  // therefore records the ELO it observes over time. The chart is labelled
  // "ELO observado por SykosTracker" and starts the first time you looked.

  async recordElo(p: PlayerProfile) {
    if (p.elo === null || !p.id) return;
    const list = (await idb.get<EloSnapshot[]>('elo', p.id).catch(() => undefined)) ?? [];
    const last = list[list.length - 1];
    if (last && last.elo === p.elo && p.fetchedAt - last.t < 6 * 3600_000) return;
    if (last && p.fetchedAt <= last.t) return;
    list.push({ t: p.fetchedAt, elo: p.elo });
    await idb.put('elo', p.id, list.slice(-500)).catch(() => undefined);
  }

  async eloHistory(id: string): Promise<EloSnapshot[]> {
    return (await idb.get<EloSnapshot[]>('elo', id).catch(() => undefined)) ?? [];
  }
}
