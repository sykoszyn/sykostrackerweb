import type { Faction, HistoryMatch, LifetimeStats, MatchStatLine, PlayerProfile } from './faceit';

export interface Record3 {
  count: number;
  wins: number;
  losses: number;
  /** 0–100, null when count is 0 */
  winRate: number | null;
}

/** Per-match stat line for one player inside a PvP-relevant match. */
export interface PvpStatLine {
  kills: number | null;
  deaths: number | null;
  kd: number | null;
  adr: number | null;
  hsPercent: number | null;
}

export interface PvpMatch {
  matchId: string;
  startedAt: number;
  faceitUrl: string;
  relation: 'teammate' | 'enemy';
  /** From "me"'s perspective. null when the match has no result (cancelled…). */
  myWin: boolean | null;
  myFaction: Faction;
  map: string | null;
  score: string | null;
  me: PvpStatLine | null;
  other: PvpStatLine | null;
}

export interface Averages {
  kd: number | null;
  adr: number | null;
  hsPercent: number | null;
  /** number of matches that contributed (stats can be missing for some) */
  sample: number;
}

export interface PvpResult {
  meId: string;
  otherId: string;
  shared: Record3;
  asTeammates: Record3;
  asEnemies: Record3;
  /** Averages computed only over matches where they were ENEMIES. */
  meVsAvg: Averages;
  otherVsAvg: Averages;
  maps: { map: string; enemy: number; teammate: number; enemyWins: number; enemyLosses: number }[];
  lastTogether: number | null;
  lastFaced: number | null;
  timeline: PvpMatch[];
  coverage: HistoryCoverage;
  /** shared matches for which per-match stats (map/K/D/ADR) were loaded */
  statsLoaded: number;
}

export interface HistoryCoverage {
  scanned: number;
  /** epoch ms of the oldest scanned match, null if none */
  oldest: number | null;
  newest: number | null;
  /** true when the full CS2 history of the player has been scanned */
  complete: boolean;
  updatedAt: number | null;
}

export interface StreakInfo {
  type: 'win' | 'loss' | null;
  length: number;
}

export interface MapWindowStats {
  map: string;
  matches: number;
  wins: number;
  losses: number;
  winRate: number | null;
  kd: number | null;
  adr: number | null;
  hsPercent: number | null;
  currentStreak: StreakInfo;
  longestWinStreak: number;
  longestLossStreak: number;
}

export interface FormSummary {
  matches: number;
  wins: number;
  losses: number;
  winRate: number | null;
  kd: number | null;
  kr: number | null;
  adr: number | null;
  hsPercent: number | null;
  avgKills: number | null;
}

export interface LobbyPlayer {
  profile: PlayerProfile | null;
  rosterId: string;
  rosterNickname: string;
  rosterAvatar: string | null;
  rosterLevel: number | null;
  lifetime: LifetimeStats | null;
  recent: MatchStatLine[];
  recent30d?: MatchStatLine[];
  error: string | null;
}

export interface LobbyTeam {
  faction: Faction;
  name: string;
  players: LobbyPlayer[];
}

export type { HistoryMatch };
