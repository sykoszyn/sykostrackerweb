/**
 * Progressive, resumable scan of a player's full CS2 match history.
 */
import { HISTORY_PAGE_SIZE } from '@shared/constants';
import type { HistoryCoverage } from '@shared/types/analytics';
import type { HistoryMatch } from '@shared/types/faceit';
import { mergeHistory } from '@shared/utils/analytics';

export const HISTORY_SCHEMA_VERSION = 2;

export interface StoredHistory {
  schemaVersion?: number;
  matches: HistoryMatch[];
  complete: boolean;
  updatedAt: number | null;
}

export type FetchPage = (opts: { offset: number; limit: number; from?: number; to?: number }) => Promise<HistoryMatch[]>;

export const EMPTY_HISTORY: StoredHistory = {
  schemaVersion: HISTORY_SCHEMA_VERSION,
  matches: [],
  complete: false,
  updatedAt: null,
};

export function coverageOf(h: StoredHistory): HistoryCoverage {
  return {
    scanned: h.matches.length,
    newest: h.matches[0]?.startedAt ?? null,
    oldest: h.matches[h.matches.length - 1]?.startedAt ?? null,
    complete: h.complete,
    updatedAt: h.updatedAt,
  };
}

const sec = (ms: number) => Math.floor(ms / 1000);

export async function scanHistory(
  stored: StoredHistory,
  fetchPage: FetchPage,
  opts: { maxPages: number; older: boolean; refreshNewer: boolean; now?: number },
): Promise<StoredHistory> {
  const now = opts.now ?? Date.now();
  const validStored = stored.schemaVersion === HISTORY_SCHEMA_VERSION;
  let matches = validStored ? stored.matches : [];
  let complete = validStored ? stored.complete : false;
  let pages = 0;
  const known = () => new Set(matches.map((m) => m.matchId));

  // 1) Sync latest pages from offset 0 (no restrictive `from` cursor) so any gap
  //    among recent matches is closed automatically.
  if (matches.length && opts.refreshNewer) {
    const syncCap = Math.min(opts.maxPages, 3);
    for (let offset = 0; pages < syncCap; offset += HISTORY_PAGE_SIZE) {
      const page = await fetchPage({ offset, limit: HISTORY_PAGE_SIZE });
      pages++;
      const ids = known();
      const fresh = page.filter((m) => !ids.has(m.matchId));
      matches = mergeHistory(matches, fresh);
      if (page.length < HISTORY_PAGE_SIZE || (offset >= HISTORY_PAGE_SIZE && fresh.length === 0)) break;
    }
  }

  // 2) First scan, or walking backwards.
  if (!complete && (opts.older || !matches.length)) {
    let offset = 0;
    let to: number | undefined = matches.length ? sec(matches[matches.length - 1].startedAt) : undefined;
    while (pages < opts.maxPages) {
      const page = await fetchPage({ offset, limit: HISTORY_PAGE_SIZE, to });
      pages++;
      const ids = known();
      const fresh = page.filter((m) => !ids.has(m.matchId));
      matches = mergeHistory(matches, fresh);
      if (page.length < HISTORY_PAGE_SIZE) {
        complete = true;
        break;
      }
      if (fresh.length === 0) {
        offset += HISTORY_PAGE_SIZE;
      } else {
        offset = 0;
        to = sec(matches[matches.length - 1].startedAt);
      }
    }
  }

  return { schemaVersion: HISTORY_SCHEMA_VERSION, matches, complete, updatedAt: now };
}
