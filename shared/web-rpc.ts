/**
 * Direct in-browser RPC executor for the standalone Web App (Vercel).
 * Reuses FaceitClient, IndexedDB cache, rate limiter, PvP & Lobby services
 * directly against the Cloudflare Worker proxy (or user's own API key).
 */
import type { RpcMap, RpcMethod } from './rpc';
import { getSettings } from './settings';
import { setLang, t } from './i18n';
import { clearCache, idb } from '@ext/background/db';
import { FaceitClient } from '@ext/background/faceit-client';
import { HttpError } from '@ext/background/rate-limiter';
import { analyzeLobby, analyzePvp, lobbyEncounters } from '@ext/background/services';
import { ConfigError, PROXY_URL, resolveKey } from '@ext/background/transport';

const client = new FaceitClient(getSettings);

type WebHandlers = { [M in RpcMethod]: (p: RpcMap[M]['req']) => Promise<RpcMap[M]['res']> };

const handlers: WebHandlers = {
  'player.resolve': (p) => client.resolvePlayer(p.query, p.force),
  'player.search': (p) => client.search(p.query),
  'player.lifetime': (p) => client.lifetime(p.id, p.force),
  'player.recent': (p) => client.recentStats(p.id, p.limit, p.force),
  'player.deepStats': (p) => client.deepStats(p.id, p.maxMatches, p.force),
  'player.history': (p) => client.historyPage(p.id, { offset: p.offset, limit: p.limit }),
  'player.elo': (p) => client.eloHistory(p.id),
  'player.lastEloDelta': (p) => client.lastEloDelta(p.id, p.currentElo),
  'player.rankings': (p) => client.rankings(p.id, p.region, p.country),
  'match.details': (p) => client.match(p.id, p.force),
  'match.stats': (p) => client.matchStats(p.id),
  'pvp.analyze': async (p) => analyzePvp(client, await getSettings(), p),
  'lobby.analyze': (p) => analyzeLobby(client, p.matchId, p.force),
  'lobby.encounters': async (p) => lobbyEncounters(client, await getSettings(), p.matchId),
  'api.status': async () => ({ keySource: resolveKey(await getSettings()).source, proxyAvailable: !!PROXY_URL }),
  'ui.openDashboard': async (p) => {
    if (p.hash) location.hash = `#${p.hash.replace(/^#/, '')}`;
    return true;
  },
  'notify.matchFound': async () => true,
  'cache.clear': async () => {
    await clearCache();
    await idb.clear('history');
    return true;
  },
  'api.test': async () => {
    try {
      const s = await getSettings();
      const probe = s.myNickname || 's1mple';
      const p = await client.resolvePlayer(probe, true);
      const via = resolveKey(s).source === 'proxy' ? t('test.viaProxy') : t('test.viaKey');
      return { ok: true, message: t('test.ok', { via, nick: `${p.nickname}${p.elo ? ` (${p.elo} ELO)` : ''}` }) };
    } catch (e) {
      return { ok: false, message: String((e as Error).message) };
    }
  },
};

export function mapWebError(e: unknown): { code: string; message: string } {
  if (e instanceof ConfigError) return { code: 'NOT_CONFIGURED', message: e.message };
  if (e instanceof HttpError) {
    const code = e.status === 404 ? 'NOT_FOUND' : e.status === 429 ? 'RATE_LIMITED' : `HTTP_${e.status}`;
    return { code, message: e.message };
  }
  if (e instanceof TypeError) return { code: 'NETWORK', message: String(e.message) };
  return { code: 'INTERNAL', message: String((e as Error)?.message ?? e) };
}

export async function runWebRpc<M extends RpcMethod>(method: M, params: RpcMap[M]['req']): Promise<RpcMap[M]['res']> {
  const s = await getSettings();
  setLang(s.language);
  const h = handlers[method] as (p: unknown) => Promise<RpcMap[M]['res']>;
  return h(params);
}
