/**
 * Inline Match Room Injector (Instant Load + Accurate Encounters + Interactive Popover):
 *  1. Works in BOTH live/veto match rooms AND finished match rooms on the
 *     Overview ("DESCRIPCIÓN GENERAL") tab — hiding automatically on the
 *     Scoreboard ("ESTADÍSTICAS") tab so the post-match scoreboard stays clean.
 *  2. Speed-optimized:
 *     - Fires `match.details`, `lobby.encounters`, and all player `recent` + `lifetime`
 *       requests in parallel immediately on room entry and renders progressively.
 *     - Injects instant placeholder cards on player rows the millisecond the DOM
 *       renders so there is zero perceived stall while API responses stream in.
 *  3. Interactive Encounter Pill ("TEAMMATE" / "VS" + crossed swords):
 *     - Always displays `TEAMMATE` (green) for your 4 teammates and `VS` (red) for the
 *       5 opponents between the nickname and level/ELO badge without truncating names.
 *     - Hovering or clicking opens a persistent interactive popover (`pointer-events: auto`)
 *       with a hide delay so you can move the mouse into it, see your exact W/L record as
 *       teammate and rival, and click any previous match row to open that FACEIT room directly.
 */
import { useEffect, useRef, useState } from 'react';
import type { LobbyPlayer, LobbyTeam } from '@shared/types/analytics';
import type { Encounter } from '@shared/utils/encounters';
import { formSummary } from '@shared/utils/analytics';
import { countSeason10Placements, isUnrankedS10, SEASON_10_PLACEMENTS } from '@shared/utils/levels';
import { fmt, pct, ratio } from '@shared/utils/format';
import { isCompetitiveMap, mapLabel, normalizeMap } from '@shared/utils/maps';
import { t } from '@shared/i18n';
import { rpc } from '@shared/rpc';

const WINDOW = 10;
const THIRTY_DAYS_MS = 30 * 86400_000;
const FINISHED_STATUSES = new Set(['FINISHED', 'CANCELLED', 'ABORTED']);
const HOST_ATTR = 'data-sykos-player-row';
const MAP_HOST_ATTR = 'data-sykos-map-veto-row';
const SWORD_ATTR = 'data-sykos-encounter-swords';
const TOOLTIP_ID = 'sykos-encounter-floating-tip';

let tipHideTimer: ReturnType<typeof setTimeout> | null = null;
let tipPinnedKey = '';

function normalizeNick(s: string | null | undefined): string {
  return (s ?? '').replace(/\s+/g, '').trim().toLowerCase();
}

function escapeHtml(s: string): string {
  return s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

function isOnScoreboardTab(): boolean {
  const path = window.location.pathname.toLowerCase();
  return /\/(scoreboard|stats|estadisticas)\b/.test(path);
}

function formatShortDate(epochMs: number): string {
  try {
    const d = new Date(epochMs);
    return d.toLocaleDateString(undefined, { day: '2-digit', month: 'short', year: '2-digit' });
  } catch {
    return '';
  }
}

function buildRowHtml(p: LobbyPlayer, loading = false): string {
  const lines = p.recent.slice(0, WINDOW);
  const f = formSummary(lines);
  const displayNick = p.profile?.nickname || p.rosterNickname || '';

  const avgKills = f.avgKills !== null ? Math.round(f.avgKills) : null;
  const avgDeaths = (() => {
    const ds = lines.map((l) => l.deaths).filter((x): x is number => x !== null);
    return ds.length ? Math.round(ds.reduce((a, b) => a + b, 0) / ds.length) : null;
  })();
  const avgAssists = (() => {
    const as = lines.map((l) => l.assists).filter((x): x is number => x !== null);
    return as.length ? Math.round(as.reduce((a, b) => a + b, 0) / as.length) : null;
  })();

  const kdaText =
    avgKills !== null && avgDeaths !== null
      ? `${avgKills}/${avgDeaths}${avgAssists !== null ? `/${avgAssists}` : ''}`
      : loading
        ? '···'
        : '—';

  const wrColor =
    f.winRate === null ? '#a1a1aa' : f.winRate >= 55 ? '#32d74b' : f.winRate <= 45 ? '#ff453a' : '#f4f4f5';
  const kdColor =
    f.kd === null ? '#a1a1aa' : f.kd >= 1.1 ? '#32d74b' : f.kd <= 0.9 ? '#ff453a' : '#f4f4f5';
  const adrColor =
    f.adr === null ? '#a1a1aa' : f.adr >= 85 ? '#32d74b' : f.adr <= 70 ? '#ff453a' : '#f4f4f5';

  const matchesCount = p.lifetime?.matches ?? null;
  const chipsHtml = Array.from({ length: WINDOW }, (_, i) => {
    const l = lines[i];
    if (!l) {
      return `<span style="display:inline-flex;align-items:center;justify-content:center;width:13px;height:13px;border-radius:3px;background:rgba(255,255,255,0.06);font-size:8px;color:#71717a;">·</span>`;
    }
    const bg = l.win === null ? 'rgba(255,255,255,0.1)' : l.win ? 'rgba(50,215,75,0.22)' : 'rgba(255,69,58,0.22)';
    const fg = l.win === null ? '#a1a1aa' : l.win ? '#4ade80' : '#f87171';
    const border = l.win === null ? 'rgba(255,255,255,0.12)' : l.win ? 'rgba(50,215,75,0.38)' : 'rgba(255,69,58,0.38)';
    const label = l.win === null ? '–' : l.win ? t('w') : t('l');
    const tip = escapeHtml(
      `${mapLabel(l.map)}${l.score ? ` (${l.score})` : ''} · K/D ${ratio(l.kd)} · ADR ${fmt(l.adr, 0)}`,
    );
    return `<span title="${tip}" style="display:inline-flex;align-items:center;justify-content:center;width:13px;height:13px;border-radius:3px;background:${bg};color:${fg};border:1px solid ${border};font-size:8px;font-weight:700;line-height:1;">${label}</span>`;
  }).join('');

  const statBlock = (val: string, lbl: string, color = '#f4f4f5', underline = false) => `
    <div style="display:flex;flex-direction:column;align-items:flex-start;min-width:0;">
      <span style="font-size:11.5px;font-weight:700;line-height:1.15;color:${color};font-variant-numeric:tabular-nums;${underline ? 'border-bottom:1.5px solid #ff5500;padding-bottom:1px;' : ''}">${val}</span>
      <span style="font-size:9px;font-weight:500;line-height:1.1;color:#8e8e93;margin-top:2px;">${lbl}</span>
    </div>
  `;

  return `
    <div style="margin-top:7px;padding:7px 9px;border:1px solid rgba(255,85,0,0.34);border-left:3px solid #ff5500;border-radius:7px;background:rgba(16,16,20,0.92);box-shadow:0 2px 8px rgba(0,0,0,0.35);font-family:Inter,system-ui,-apple-system,sans-serif;pointer-events:auto;cursor:pointer;">
      <div style="display:flex;align-items:center;justify-content:space-between;gap:6px;margin-bottom:6px;">
        <div style="display:flex;align-items:center;gap:5px;min-width:0;">
          <span style="font-size:9.5px;font-weight:700;color:#ff7733;letter-spacing:0.01em;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;max-width:105px;">${escapeHtml(displayNick)}</span>
          ${
            isUnrankedS10(p.profile?.level ?? p.rosterLevel, p.profile?.elo, p.recent)
              ? `<span title="Calibrando Season 10 (${countSeason10Placements(p.recent)}/${SEASON_10_PLACEMENTS} partidas)" style="font-size:8px;font-weight:800;color:#ff8547;background:rgba(255,106,31,0.16);border:1px solid rgba(255,106,31,0.42);padding:1px 4px;border-radius:3px;white-space:nowrap;flex-shrink:0;">S10 · ${countSeason10Placements(p.recent)}/${SEASON_10_PLACEMENTS}</span>`
              : `<span style="font-size:8.5px;font-weight:500;color:#71717a;">· ${t('lobby.lastMaps')}</span>`
          }
        </div>
        <div style="display:flex;align-items:center;gap:2px;flex-shrink:0;">${chipsHtml}</div>
      </div>
      <div style="display:grid;grid-template-columns:repeat(6,minmax(0,1fr));gap:4px;align-items:end;">
        ${statBlock(matchesCount !== null ? fmt(matchesCount) : loading ? '···' : '—', 'Matches', '#e4e4e7')}
        ${statBlock(f.winRate !== null ? pct(f.winRate) : loading ? '···' : '—', 'Wins', wrColor, true)}
        ${statBlock(kdaText, 'K/D/A', '#e4e4e7')}
        ${statBlock(f.kd !== null ? ratio(f.kd) : loading ? '···' : '—', 'K/D', kdColor)}
        ${statBlock(f.kr !== null ? ratio(f.kr) : loading ? '···' : '—', 'K/R', '#e4e4e7')}
        ${statBlock(f.adr !== null ? fmt(f.adr, 1) : loading ? '···' : '—', 'ADR', adrColor)}
      </div>
    </div>
  `;
}

interface TeamMap30d {
  matches: number;
  wins: number;
  winRate: number | null;
}

function computeTeamMap30d(players: LobbyPlayer[], mapKey: string): TeamMap30d {
  const cutoff = Date.now() - THIRTY_DAYS_MS;
  let matches = 0;
  let wins = 0;
  let decided = 0;

  for (const p of players) {
    const source = p.recent30d ?? p.recent.filter((l) => l.finishedAt !== null && l.finishedAt >= cutoff);
    for (const l of source) {
      if (normalizeMap(l.map) !== mapKey) continue;
      matches++;
      if (l.win !== null) {
        decided++;
        if (l.win) wins++;
      }
    }
  }

  return {
    matches,
    wins,
    winRate: decided > 0 ? Math.round((wins / decided) * 100) : null,
  };
}

function buildMapVetoHtml(mapKey: string, myTeam: TeamMap30d, enemyTeam: TeamMap30d, hasMyTeam: boolean): string {
  const totalAll10 = myTeam.matches + enemyTeam.matches;

  const teamPill = (label: string, stats: TeamMap30d, accent: string) => {
    const wrStr = stats.winRate !== null ? ` · ${stats.winRate}% WR` : '';
    const countColor = stats.matches === 0 ? '#71717a' : accent;
    return `
      <span style="display:inline-flex;align-items:center;gap:4px;padding:2px 6px;border-radius:4px;background:rgba(255,255,255,0.05);border:1px solid rgba(255,255,255,0.08);font-size:10px;line-height:1.2;font-variant-numeric:tabular-nums;">
        <span style="color:#a1a1aa;font-weight:500;">${escapeHtml(label)}:</span>
        <strong style="color:${countColor};font-weight:700;">${stats.matches}</strong>
        <span style="color:#8e8e93;font-size:9.5px;">${stats.matches === 1 ? 'mapa' : 'mapas'}${wrStr}</span>
      </span>
    `;
  };

  const leftLabel = hasMyTeam ? 'Nosotros' : 'Equipo 1';
  const rightLabel = hasMyTeam ? 'Rival' : 'Equipo 2';

  return `
    <div style="margin-top:4px;padding:4px 7px;border:1px solid rgba(255,85,0,0.28);border-left:2.5px solid #ff5500;border-radius:5px;background:rgba(16,16,20,0.92);font-family:Inter,system-ui,-apple-system,sans-serif;display:flex;align-items:center;justify-content:space-between;flex-wrap:wrap;gap:4px;pointer-events:auto;" title="${escapeHtml(mapLabel(mapKey))} — Partidas jugadas por los 5 jugadores de cada equipo en los últimos 30 días">
      <div style="display:flex;align-items:center;gap:4px;flex-wrap:wrap;">
        ${teamPill(leftLabel, myTeam, '#32d74b')}
        ${teamPill(rightLabel, enemyTeam, '#ff7733')}
      </div>
      <span style="font-size:9px;font-weight:600;color:#71717a;white-space:nowrap;">30d · Total: <strong style="color:#d4d4d8;">${totalAll10}</strong></span>
    </div>
  `;
}

function cancelHideEncounterTooltip() {
  if (tipHideTimer) {
    clearTimeout(tipHideTimer);
    tipHideTimer = null;
  }
}

function scheduleHideEncounterTooltip(delay = 220) {
  cancelHideEncounterTooltip();
  tipHideTimer = setTimeout(() => {
    const tip = document.getElementById(TOOLTIP_ID);
    if (tip) tip.style.display = 'none';
    tipPinnedKey = '';
  }, delay);
}

function hideEncounterTooltipNow() {
  cancelHideEncounterTooltip();
  const tip = document.getElementById(TOOLTIP_ID);
  if (tip) tip.style.display = 'none';
  tipPinnedKey = '';
}

function ensureEncounterTooltipEl(): HTMLElement {
  let tip = document.getElementById(TOOLTIP_ID);
  if (!tip) {
    tip = document.createElement('div');
    tip.id = TOOLTIP_ID;
    tip.style.cssText =
      'position:fixed;z-index:2147483647;pointer-events:auto;background:rgba(13,13,18,0.98);border:1px solid rgba(255,106,31,0.5);border-left:3px solid #ff5500;border-radius:9px;padding:9px 11px;box-shadow:0 14px 36px rgba(0,0,0,0.9);font-family:Inter,system-ui,-apple-system,sans-serif;font-size:11px;color:#f4f4f5;min-width:225px;max-width:290px;backdrop-filter:blur(10px);';
    tip.addEventListener('mouseenter', () => {
      cancelHideEncounterTooltip();
    });
    tip.addEventListener('mouseleave', () => {
      scheduleHideEncounterTooltip(180);
    });
    document.body.appendChild(tip);
  }
  return tip;
}

function showEncounterTooltip(
  anchor: HTMLElement,
  playerId: string,
  displayNick: string,
  relation: 'me' | 'teammate' | 'rival' | 'other',
  enc: Encounter | undefined,
  encLoading: boolean,
) {
  cancelHideEncounterTooltip();
  const tip = ensureEncounterTooltipEl();
  const key = `${playerId}:${encLoading ? '1' : '0'}:${enc?.together.count ?? 0}:${enc?.rival.count ?? 0}:${enc?.matches?.length ?? 0}`;

  if (tipPinnedKey !== key) {
    tipPinnedKey = key;
    const roleTag =
      relation === 'teammate'
        ? '<span style="font-size:9px;font-weight:800;color:#4ade80;background:rgba(50,215,75,0.14);border:1px solid rgba(50,215,75,0.35);padding:1px 5px;border-radius:4px;">TEAMMATE</span>'
        : relation === 'rival'
          ? '<span style="font-size:9px;font-weight:800;color:#f87171;background:rgba(255,69,58,0.16);border:1px solid rgba(255,69,58,0.38);padding:1px 5px;border-radius:4px;">RIVAL</span>'
          : '';

    const parts: string[] = [];
    parts.push(`
      <div style="display:flex;align-items:center;justify-content:space-between;gap:8px;margin-bottom:6px;border-bottom:1px solid rgba(255,255,255,0.09);padding-bottom:5px;">
        <span style="font-weight:700;font-size:11.5px;color:#ff8547;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">${escapeHtml(displayNick)}</span>
        ${roleTag}
      </div>
    `);

    const togetherCount = enc?.together.count ?? 0;
    const rivalCount = enc?.rival.count ?? 0;

    if (togetherCount > 0 || rivalCount > 0) {
      if (togetherCount > 0) {
        parts.push(`
          <div style="display:flex;align-items:center;justify-content:space-between;gap:10px;margin-bottom:3px;">
            <span style="color:#a1a1aa;">En equipo (<strong style="color:#e4e4e7;">${togetherCount}</strong>):</span>
            <span style="font-weight:700;font-variant-numeric:tabular-nums;">
              <span style="color:#4ade80;">${enc!.together.wins}W</span>
              <span style="color:#71717a;"> · </span>
              <span style="color:#f87171;">${enc!.together.losses}L</span>
            </span>
          </div>
        `);
      }
      if (rivalCount > 0) {
        parts.push(`
          <div style="display:flex;align-items:center;justify-content:space-between;gap:10px;margin-bottom:5px;">
            <span style="color:#a1a1aa;">En contra (<strong style="color:#e4e4e7;">${rivalCount}</strong>):</span>
            <span style="font-weight:700;font-variant-numeric:tabular-nums;">
              <span style="color:#4ade80;">${enc!.rival.wins}W</span>
              <span style="color:#71717a;"> · </span>
              <span style="color:#f87171;">${enc!.rival.losses}L</span>
            </span>
          </div>
        `);
      }

      const matches = enc?.matches ?? [];
      if (matches.length > 0) {
        const rowsHtml = matches
          .slice(0, 8)
          .map((m) => {
            const relColor = m.relation === 'together' ? '#4ade80' : '#f87171';
            const relLabel = m.relation === 'together' ? 'CON' : 'VS';
            const resText = m.win === true ? 'W' : m.win === false ? 'L' : '—';
            const resColor = m.win === true ? '#4ade80' : m.win === false ? '#f87171' : '#a1a1aa';
            const dateStr = formatShortDate(m.startedAt);
            const roomUrl = escapeHtml(m.faceitUrl || `https://www.faceit.com/es/cs2/room/${encodeURIComponent(m.matchId)}`);
            return `
              <a href="${roomUrl}" target="_blank" rel="noopener noreferrer"
                 style="display:flex;align-items:center;justify-content:space-between;gap:8px;padding:4px 6px;margin-top:3px;border-radius:5px;background:rgba(255,255,255,0.04);border:1px solid rgba(255,255,255,0.07);text-decoration:none;color:#e4e4e7;font-size:10.5px;transition:background 0.12s ease;"
                 onmouseover="this.style.background='rgba(255,106,31,0.16)';this.style.borderColor='rgba(255,106,31,0.45)';"
                 onmouseout="this.style.background='rgba(255,255,255,0.04)';this.style.borderColor='rgba(255,255,255,0.07)';">
                <span style="display:inline-flex;align-items:center;gap:5px;">
                  <span style="font-size:8.5px;font-weight:800;color:${relColor};background:rgba(255,255,255,0.06);padding:1px 4px;border-radius:3px;">${relLabel}</span>
                  <span style="color:#a1a1aa;font-variant-numeric:tabular-nums;">${escapeHtml(dateStr)}</span>
                </span>
                <span style="display:inline-flex;align-items:center;gap:5px;font-weight:700;">
                  <span style="color:${resColor};">${resText}</span>
                  <span style="color:#ff8547;font-size:10px;">↗</span>
                </span>
              </a>
            `;
          })
          .join('');

        parts.push(`
          <div style="margin-top:5px;padding-top:5px;border-top:1px solid rgba(255,255,255,0.08);">
            <div style="font-size:9px;font-weight:700;text-transform:uppercase;letter-spacing:0.06em;color:#71717a;margin-bottom:2px;">
              Partidas previas (clic para abrir)
            </div>
            ${rowsHtml}
          </div>
        `);
      }
    } else if (encLoading) {
      parts.push(`
        <div style="color:#a1a1aa;font-size:10.5px;">
          Buscando partidas previas en tu historial...
        </div>
      `);
    } else {
      parts.push(`
        <div style="color:#a1a1aa;font-size:10.5px;">
          Sin partidas previas registradas en tu historial escaneado.
        </div>
      `);
    }

    tip.innerHTML = parts.join('');
  }

  tip.style.display = 'block';
  const r = anchor.getBoundingClientRect();
  const tipRect = tip.getBoundingClientRect();
  const spaceAbove = r.top;
  const top =
    spaceAbove >= tipRect.height + 12
      ? Math.max(8, r.top - tipRect.height - 6)
      : Math.min(window.innerHeight - tipRect.height - 8, r.bottom + 6);
  const left = Math.min(window.innerWidth - tipRect.width - 8, Math.max(8, r.left + r.width / 2 - tipRect.width / 2));
  tip.style.top = `${top}px`;
  tip.style.left = `${left}px`;
}

function buildRoleAndHistoryBadgeHtml(
  relation: 'me' | 'teammate' | 'rival' | 'other',
  enc: Encounter | undefined,
): string {
  if (relation === 'me') return '';

  const crossedSwordsSvg = (color: string) => `
    <svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="${color}" stroke-width="2.3" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" style="display:block;flex-shrink:0;">
      <polyline points="14.5 17.5 3 6 3 3 6 3 17.5 14.5"/>
      <line x1="13" y1="19" x2="19" y2="13"/>
      <line x1="16" y1="16" x2="20" y2="20"/>
      <line x1="19" y1="21" x2="21" y2="19"/>
      <polyline points="14.5 6.5 18 3 21 3 21 6 17.5 9.5"/>
      <line x1="5" y1="14" x2="9" y2="18"/>
      <line x1="7" y1="17" x2="4" y2="20"/>
      <line x1="3" y1="19" x2="5" y2="21"/>
    </svg>
  `;

  const pills: string[] = [];

  if (relation === 'teammate') {
    const prevWith = enc?.together.count ?? 0;
    const suffix = prevWith > 0 ? ` · ${prevWith}` : '';
    pills.push(`
      <span style="display:inline-flex;align-items:center;gap:3px;padding:1.5px 5px;border-radius:4px;background:rgba(50,215,75,0.15);border:1px solid rgba(50,215,75,0.42);color:#4ade80;font-size:8.5px;font-weight:800;letter-spacing:0.04em;line-height:1;white-space:nowrap;flex-shrink:0;">
        ${crossedSwordsSvg('#4ade80')}
        <span>TEAMMATE${suffix}</span>
      </span>
    `);
  } else if (relation === 'rival') {
    const prevVs = enc?.rival.count ?? 0;
    const suffix = prevVs > 0 ? ` · ${prevVs}` : '';
    pills.push(`
      <span style="display:inline-flex;align-items:center;gap:3px;padding:1.5px 5px;border-radius:4px;background:rgba(255,69,58,0.16);border:1px solid rgba(255,69,58,0.45);color:#f87171;font-size:8.5px;font-weight:800;letter-spacing:0.04em;line-height:1;white-space:nowrap;flex-shrink:0;">
        ${crossedSwordsSvg('#f87171')}
        <span>VS${suffix}</span>
      </span>
    `);
  }

  if (relation === 'teammate' && (enc?.rival.count ?? 0) > 0) {
    pills.push(`
      <span style="display:inline-flex;align-items:center;gap:2px;padding:1.5px 4px;border-radius:4px;background:rgba(255,69,58,0.14);border:1px solid rgba(255,69,58,0.35);color:#fca5a5;font-size:8px;font-weight:700;line-height:1;white-space:nowrap;flex-shrink:0;">
        <span>vs ${enc!.rival.count}</span>
      </span>
    `);
  } else if (relation === 'rival' && (enc?.together.count ?? 0) > 0) {
    pills.push(`
      <span style="display:inline-flex;align-items:center;gap:2px;padding:1.5px 4px;border-radius:4px;background:rgba(50,215,75,0.14);border:1px solid rgba(50,215,75,0.35);color:#86efac;font-size:8px;font-weight:700;line-height:1;white-space:nowrap;flex-shrink:0;">
        <span>con ${enc!.together.count}</span>
      </span>
    `);
  }

  return pills.join('');
}

function injectEncounterSwords(
  card: HTMLElement,
  p: LobbyPlayer,
  relation: 'me' | 'teammate' | 'rival' | 'other',
  enc: Encounter | undefined,
  encLoading: boolean,
) {
  const existing = card.querySelector<HTMLElement>(`[${SWORD_ATTR}="${p.rosterId}"]`);

  if (relation === 'me' || relation === 'other') {
    if (existing) existing.remove();
    return;
  }

  const displayNick = p.profile?.nickname || p.rosterNickname || '';
  const target = normalizeNick(displayNick);
  const hash = `${relation}|${encLoading ? '1' : '0'}|${enc?.together.count ?? 0}:${enc?.together.wins ?? 0}:${enc?.together.losses ?? 0}|${enc?.rival.count ?? 0}:${enc?.rival.wins ?? 0}:${enc?.rival.losses ?? 0}|${enc?.matches?.[0]?.matchId ?? ''}`;
  const innerHtml = buildRoleAndHistoryBadgeHtml(relation, enc);

  if (existing) {
    (existing as any).__sykosEnc = enc;
    (existing as any).__sykosRel = relation;
    (existing as any).__sykosNick = displayNick;
    (existing as any).__sykosEncLoading = encLoading;
    if (existing.getAttribute('data-sykos-enc-hash') !== hash) {
      existing.setAttribute('data-sykos-enc-hash', hash);
      existing.innerHTML = innerHtml;
      const tip = document.getElementById(TOOLTIP_ID);
      if (tip && tip.style.display === 'block' && tipPinnedKey?.startsWith(`${p.rosterId}:`)) {
        showEncounterTooltip(existing, p.rosterId, displayNick, relation, enc, encLoading);
      }
    }
    return;
  }

  let nickEl: HTMLElement | null = null;
  const candidates = card.querySelectorAll<HTMLElement>('a, span, div, p, strong');
  for (const el of candidates) {
    if (el.closest(`[${HOST_ATTR}]`) || el.closest(`[${SWORD_ATTR}]`)) continue;
    if (el.children.length > 1) continue;
    if (normalizeNick(el.textContent) === target) {
      nickEl = el;
      break;
    }
  }
  if (!nickEl) return;

  nickEl.style.flexShrink = '0';
  nickEl.style.maxWidth = 'none';
  if (nickEl.parentElement && nickEl.parentElement !== card) {
    nickEl.parentElement.style.flexShrink = '0';
    nickEl.parentElement.style.overflow = 'visible';
  }

  let headerRow: HTMLElement | null = null;
  let nickGroup: HTMLElement = nickEl;
  let cur: HTMLElement | null = nickEl.parentElement;
  for (let depth = 0; cur && cur !== card && depth < 5; depth++) {
    const cs = window.getComputedStyle(cur);
    const rect = cur.getBoundingClientRect();
    if ((cs.display === 'flex' || cs.display === 'inline-flex') && rect.width >= 150 && cur.children.length >= 2) {
      headerRow = cur;
      break;
    }
    nickGroup = cur;
    cur = cur.parentElement;
  }

  const badge = document.createElement('span');
  badge.setAttribute(SWORD_ATTR, p.rosterId);
  badge.setAttribute('data-sykos-enc-hash', hash);
  (badge as any).__sykosEnc = enc;
  (badge as any).__sykosRel = relation;
  (badge as any).__sykosNick = displayNick;
  (badge as any).__sykosEncLoading = encLoading;
  badge.style.cssText =
    'display:inline-flex;align-items:center;gap:3px;margin:0 5px;cursor:pointer;flex-shrink:0;vertical-align:middle;transition:transform 0.12s ease;';
  badge.innerHTML = innerHtml;

  badge.addEventListener('mouseenter', () => {
    badge.style.transform = 'scale(1.06)';
    showEncounterTooltip(
      badge,
      p.rosterId,
      (badge as any).__sykosNick || displayNick,
      (badge as any).__sykosRel || relation,
      (badge as any).__sykosEnc,
      !!(badge as any).__sykosEncLoading,
    );
  });
  badge.addEventListener('mouseleave', () => {
    badge.style.transform = 'scale(1)';
    scheduleHideEncounterTooltip(240);
  });
  badge.addEventListener('click', (ev) => {
    ev.stopPropagation();
    showEncounterTooltip(
      badge,
      p.rosterId,
      (badge as any).__sykosNick || displayNick,
      (badge as any).__sykosRel || relation,
      (badge as any).__sykosEnc,
      !!(badge as any).__sykosEncLoading,
    );
  });

  if (headerRow && nickGroup.parentElement === headerRow) {
    nickGroup.style.flexShrink = '0';
    nickGroup.insertAdjacentElement('afterend', badge);
  } else {
    nickEl.insertAdjacentElement('afterend', badge);
  }
}

function findEnclosingCard(el: HTMLElement): HTMLElement | null {
  let cur: HTMLElement | null = el.parentElement;
  for (let depth = 0; cur && depth < 10; depth++) {
    if (cur.tagName === 'BODY' || cur.tagName === 'MAIN') break;
    const rect = cur.getBoundingClientRect();
    if (rect.width >= 200 && rect.width <= 620 && rect.height >= 40 && rect.height <= 240) {
      const playerLinks = cur.querySelectorAll('a[href*="/players/"]');
      const distinct = new Set<string>();
      playerLinks.forEach((l) => {
        const m = decodeURIComponent(l.getAttribute('href') ?? '').match(/\/players\/([^/?#]+)/i);
        if (m?.[1]) distinct.add(normalizeNick(m[1]));
      });
      if (distinct.size <= 1) {
        return cur;
      }
    }
    cur = cur.parentElement;
  }
  return null;
}

function findPlayerCardForNickname(nickname: string): HTMLElement | null {
  const target = normalizeNick(nickname);
  if (!target) return null;

  const links = document.querySelectorAll<HTMLAnchorElement>('a[href*="/players/"]');
  for (const a of links) {
    if (a.closest('#sykostracker-root') || a.closest(`[${HOST_ATTR}]`) || a.closest(`[${MAP_HOST_ATTR}]`)) continue;
    const hrefMatch = decodeURIComponent(a.getAttribute('href') ?? '').match(/\/players\/([^/?#]+)/i);
    const linkNick = normalizeNick(hrefMatch?.[1] ?? a.textContent);
    if (linkNick !== target) continue;

    const card = findEnclosingCard(a);
    if (card) return card;
  }

  const main = document.querySelector('main') ?? document.body;
  const leaves = main.querySelectorAll<HTMLElement>('span, div, p, a, strong');
  for (const el of leaves) {
    if (el.children.length > 0) continue;
    if (el.closest('#sykostracker-root') || el.closest(`[${HOST_ATTR}]`) || el.closest(`[${MAP_HOST_ATTR}]`)) continue;
    if (normalizeNick(el.textContent) !== target) continue;
    const rect = el.getBoundingClientRect();
    if (rect.width === 0 || rect.height === 0) continue;
    const card = findEnclosingCard(el);
    if (card) return card;
  }

  return null;
}

function injectIntoCard(card: HTMLElement, p: LobbyPlayer, loading: boolean) {
  const existing = card.querySelector<HTMLElement>(`[${HOST_ATTR}="${p.rosterId}"]`);
  const html = buildRowHtml(p, loading);
  if (existing) {
    if (existing.getAttribute('data-sykos-hash') !== html) {
      existing.innerHTML = html;
      existing.setAttribute('data-sykos-hash', html);
    }
    return;
  }

  card.querySelectorAll(`[${HOST_ATTR}]`).forEach((n) => n.remove());

  const box = document.createElement('div');
  box.setAttribute(HOST_ATTR, p.rosterId);
  box.setAttribute('data-sykos-hash', html);
  box.style.width = '100%';
  box.style.boxSizing = 'border-box';
  box.innerHTML = html;
  box.addEventListener('click', (ev) => {
    ev.stopPropagation();
    void rpc('ui.openDashboard', { hash: `player/${encodeURIComponent(p.rosterId)}` }).catch(() => undefined);
  });

  const cs = window.getComputedStyle(card);
  if (cs.display === 'flex' && cs.flexDirection === 'row') {
    card.style.flexWrap = 'wrap';
  }
  card.appendChild(box);
}

function resolveUnmatchedBySiblingCards(
  teamPlayers: LobbyPlayer[],
  matchedByPlayerId: Map<string, HTMLElement>,
  encountersById: Record<string, Encounter>,
  encLoading: boolean,
  loadedPlayerIds: Set<string>,
  getRelation: (id: string) => 'me' | 'teammate' | 'rival' | 'other',
) {
  const matchedCards = teamPlayers
    .map((p) => matchedByPlayerId.get(p.rosterId))
    .filter((c): c is HTMLElement => !!c);
  const unmatchedPlayers = teamPlayers.filter((p) => !matchedByPlayerId.has(p.rosterId));

  if (matchedCards.length < 3 || unmatchedPlayers.length === 0) return;

  const refRect = matchedCards[0].getBoundingClientRect();
  const refCenterX = refRect.left + refRect.width / 2;

  let listContainer: HTMLElement | null = matchedCards[0].parentElement;
  for (let depth = 0; listContainer && depth < 5; depth++) {
    const containedCount = matchedCards.filter((c) => listContainer!.contains(c)).length;
    if (containedCount === matchedCards.length) break;
    listContainer = listContainer.parentElement;
  }
  if (!listContainer) return;

  const allMatchedSet = new Set<HTMLElement>(matchedByPlayerId.values());
  const candidateCards: HTMLElement[] = [];

  const divs = listContainer.querySelectorAll<HTMLElement>('div');
  for (const div of divs) {
    if (allMatchedSet.has(div)) continue;
    if (div.closest('#sykostracker-root') || div.closest(`[${HOST_ATTR}]`)) continue;

    let overlaps = false;
    for (const mc of allMatchedSet) {
      if (mc.contains(div) || div.contains(mc)) {
        overlaps = true;
        break;
      }
    }
    if (overlaps) continue;

    const r = div.getBoundingClientRect();
    const centerX = r.left + r.width / 2;
    if (
      Math.abs(centerX - refCenterX) < 35 &&
      Math.abs(r.width - refRect.width) < 35 &&
      r.height >= 44 &&
      r.height <= 160 &&
      div.querySelector('img')
    ) {
      const hasQualifyingChild = Array.from(div.querySelectorAll<HTMLElement>('div')).some((ch) => {
        const cr = ch.getBoundingClientRect();
        return (
          Math.abs(cr.left + cr.width / 2 - refCenterX) < 35 &&
          Math.abs(cr.width - refRect.width) < 35 &&
          cr.height >= 44 &&
          cr.height <= 160 &&
          ch.querySelector('img')
        );
      });
      if (!hasQualifyingChild) {
        candidateCards.push(div);
      }
    }
  }

  candidateCards.sort((a, b) => a.getBoundingClientRect().top - b.getBoundingClientRect().top);

  if (candidateCards.length === unmatchedPlayers.length) {
    for (let i = 0; i < unmatchedPlayers.length; i++) {
      const up = unmatchedPlayers[i];
      matchedByPlayerId.set(up.rosterId, candidateCards[i]);
      injectIntoCard(candidateCards[i], up, !loadedPlayerIds.has(up.rosterId));
      injectEncounterSwords(candidateCards[i], up, getRelation(up.rosterId), encountersById[up.rosterId], encLoading);
    }
  }
}

function collectAllElements(root: ParentNode): HTMLElement[] {
  const out: HTMLElement[] = [];
  const walk = (node: ParentNode) => {
    node.querySelectorAll<HTMLElement>('*').forEach((el) => {
      if (el.id === 'sykostracker-root' || el.hasAttribute(HOST_ATTR) || el.hasAttribute(MAP_HOST_ATTR)) return;
      out.push(el);
      if (el.shadowRoot) walk(el.shadowRoot);
    });
  };
  walk(root);
  return out;
}

const MAP_NAME_PATTERNS: [string, RegExp][] = [
  ['de_mirage', /mirage/i],
  ['de_inferno', /inferno/i],
  ['de_nuke', /nuke/i],
  ['de_ancient', /ancient/i],
  ['de_anubis', /anubis/i],
  ['de_dust2', /dust\s*2|dust\s*ii/i],
  ['de_train', /train/i],
  ['de_overpass', /overpass/i],
  ['de_vertigo', /vertigo/i],
  ['de_cache', /cache/i],
];

function countDistinctMapsInElement(el: HTMLElement): number {
  const clone = el.cloneNode(true) as HTMLElement;
  clone.querySelectorAll(`[${MAP_HOST_ATTR}]`).forEach((n) => n.remove());
  const text = clone.textContent || '';
  let count = 0;
  for (const [, re] of MAP_NAME_PATTERNS) {
    if (re.test(text)) count++;
  }
  return count;
}

function findMapCardForKey(mapKey: string): HTMLElement | null {
  const targetLabel = mapLabel(mapKey).toLowerCase();
  const allEls = collectAllElements(document.body ?? document);

  for (const el of allEls) {
    if (el.children.length > 0) continue;
    if (el.closest('#sykostracker-root') || el.closest(`[${HOST_ATTR}]`) || el.closest(`[${MAP_HOST_ATTR}]`)) continue;

    const txt = (el.textContent ?? '').replace(/\s+/g, ' ').trim().toLowerCase();
    if (!txt || txt.length > 24) continue;
    const normalized = normalizeMap(txt);
    if (normalized !== mapKey && txt !== targetLabel) continue;

    const r = el.getBoundingClientRect();
    if (r.width === 0 || r.height === 0) continue;

    let bestCard: HTMLElement | null = null;
    let cur: HTMLElement | null = el.parentElement;
    for (let depth = 0; cur && depth < 7; depth++) {
      if (cur.tagName === 'BODY' || cur.tagName === 'MAIN') break;
      const rect = cur.getBoundingClientRect();
      if (rect.width >= 140 && rect.width <= 640 && rect.height >= 28 && rect.height <= 120) {
        if (countDistinctMapsInElement(cur) === 1) {
          bestCard = cur;
          const bg = window.getComputedStyle(cur).backgroundImage;
          if (cur.querySelector('img') || cur.tagName === 'BUTTON' || (bg && bg !== 'none')) {
            return cur;
          }
        } else {
          break;
        }
      }
      cur = cur.parentElement;
    }
    if (bestCard) return bestCard;
  }
  return null;
}

function injectMapVetoStats(card: HTMLElement, mapKey: string, html: string) {
  const existing = card.querySelector<HTMLElement>(`[${MAP_HOST_ATTR}="${mapKey}"]`);
  if (existing) {
    if (existing.getAttribute('data-sykos-hash') !== html) {
      existing.innerHTML = html;
      existing.setAttribute('data-sykos-hash', html);
    }
    return;
  }

  const box = document.createElement('div');
  box.setAttribute(MAP_HOST_ATTR, mapKey);
  box.setAttribute('data-sykos-hash', html);
  box.style.width = '100%';
  box.style.boxSizing = 'border-box';
  box.innerHTML = html;

  const cs = window.getComputedStyle(card);
  if (cs.display === 'flex' && cs.flexDirection === 'row') {
    card.style.flexWrap = 'wrap';
  }
  card.appendChild(box);
}

function cleanupAllInjected() {
  document.querySelectorAll(`[${HOST_ATTR}], [${MAP_HOST_ATTR}], [${SWORD_ATTR}]`).forEach((el) => el.remove());
  hideEncounterTooltipNow();
}

const COMPETITIVE_POOL = [
  'de_mirage',
  'de_inferno',
  'de_nuke',
  'de_ancient',
  'de_anubis',
  'de_dust2',
  'de_train',
  'de_overpass',
  'de_vertigo',
];

export function MatchroomInlineStats({ matchId, myPlayerId }: { matchId: string; myPlayerId: string }) {
  const [matchData, setMatchData] = useState<Awaited<ReturnType<typeof rpc<'match.details'>>> | null>(null);
  const [playersById, setPlayersById] = useState<Record<string, LobbyPlayer>>({});
  const [loadedIds, setLoadedIds] = useState<Set<string>>(() => new Set());
  const [encountersById, setEncountersById] = useState<Record<string, Encounter>>({});
  const [encLoading, setEncLoading] = useState<boolean>(true);
  const [, setTick] = useState(0);

  useEffect(() => {
    let cancelled = false;
    let pollTimer: ReturnType<typeof setInterval> | null = null;

    let encTimeout: ReturnType<typeof setTimeout> | null = null;
    let encDeepTimer: ReturnType<typeof setTimeout> | null = null;
    if (myPlayerId) {
      setEncLoading(true);
      encTimeout = setTimeout(() => {
        if (!cancelled) setEncLoading(false);
      }, 12_000);

      const fetchEncounters = (attempt = 0) => {
        void rpc('lobby.encounters', { matchId })
          .then((res) => {
            if (cancelled) return;
            if (encTimeout) {
              clearTimeout(encTimeout);
              encTimeout = null;
            }
            if (res?.byId) setEncountersById(res.byId);
            setEncLoading(false);
            // Pick up deeper background scan results shortly after the fast pass
            if (attempt === 0 && res?.coverage && !res.coverage.complete && res.coverage.scanned < 800) {
              encDeepTimer = setTimeout(() => {
                if (!cancelled) fetchEncounters(1);
              }, 3_500);
            }
          })
          .catch(() => {
            if (cancelled) return;
            if (attempt < 1) {
              setTimeout(() => {
                if (!cancelled) fetchEncounters(attempt + 1);
              }, 1_500);
            } else {
              if (encTimeout) {
                clearTimeout(encTimeout);
                encTimeout = null;
              }
              setEncLoading(false);
            }
          });
      };
      fetchEncounters(0);
    } else {
      setEncLoading(false);
    }

    const loadMatch = async (force = false) => {
      try {
        const m = await rpc('match.details', { id: matchId, force });
        if (cancelled) return;
        setMatchData(m);
        const isFinished = FINISHED_STATUSES.has((m.status ?? '').toUpperCase());
        if (isFinished) {
          if (pollTimer) {
            clearInterval(pollTimer);
            pollTimer = null;
          }
        } else if (!pollTimer) {
          pollTimer = setInterval(() => {
            void loadMatch(true);
          }, 20_000);
        }
      } catch {
        /* ignore */
      }
    };

    void loadMatch(false);
    return () => {
      cancelled = true;
      if (pollTimer) clearInterval(pollTimer);
      if (encTimeout) clearTimeout(encTimeout);
      if (encDeepTimer) clearTimeout(encDeepTimer);
    };
  }, [matchId, myPlayerId]);

  const isFinished = !!matchData && FINISHED_STATUSES.has((matchData.status ?? '').toUpperCase());

  useEffect(() => {
    if (!matchData) return;
    let cancelled = false;
    const cutoff30d = Date.now() - THIRTY_DAYS_MS;

    const rosterPlayers = [...matchData.teams.faction1.players, ...matchData.teams.faction2.players];

    setPlayersById((prev) => {
      const next = { ...prev };
      for (const rp of rosterPlayers) {
        if (!next[rp.id]) {
          next[rp.id] = {
            rosterId: rp.id,
            rosterNickname: rp.nickname,
            rosterAvatar: rp.avatar,
            rosterLevel: rp.level,
            profile: null,
            lifetime: null,
            recent: [],
            recent30d: [],
            error: null,
          };
        }
      }
      return next;
    });

    const applyLines = (rp: (typeof rosterPlayers)[number], lines: Awaited<ReturnType<typeof rpc<'player.recent'>>>) => {
      if (cancelled) return;
      const recent30d = lines.filter((l) => l.finishedAt !== null && l.finishedAt >= cutoff30d);
      setLoadedIds((prev) => {
        if (prev.has(rp.id)) return prev;
        const next = new Set(prev);
        next.add(rp.id);
        return next;
      });
      setPlayersById((prev) => ({
        ...prev,
        [rp.id]: {
          ...(prev[rp.id] ?? {
            rosterId: rp.id,
            rosterNickname: rp.nickname,
            rosterAvatar: rp.avatar,
            rosterLevel: rp.level,
            profile: null,
            lifetime: null,
            error: null,
          }),
          recent: lines.slice(0, 20),
          recent30d,
        },
      }));
    };

    for (const rp of rosterPlayers) {
      // Fast pass (limit=20): renders player cards + initial map counts immediately
      void rpc('player.recent', { id: rp.id, limit: 20 })
        .then((fastLines) => {
          applyLines(rp, fastLines);
          const oldestFast = fastLines[fastLines.length - 1]?.finishedAt ?? null;
          const needsMoreFor30d = fastLines.length >= 20 && (oldestFast === null || oldestFast >= cutoff30d);
          if (!cancelled && needsMoreFor30d) {
            void rpc('player.recent', { id: rp.id, limit: 100 })
              .then((fullLines) => applyLines(rp, fullLines))
              .catch(() => undefined);
          }
        })
        .catch(() => {
          if (cancelled) return;
          setLoadedIds((prev) => {
            const next = new Set(prev);
            next.add(rp.id);
            return next;
          });
        });

      void rpc('player.lifetime', { id: rp.id })
        .then((lifetime) => {
          if (cancelled) return;
          setPlayersById((prev) => ({
            ...prev,
            [rp.id]: {
              ...(prev[rp.id] ?? {
                rosterId: rp.id,
                rosterNickname: rp.nickname,
                rosterAvatar: rp.avatar,
                rosterLevel: rp.level,
                profile: null,
                lifetime: null,
                recent: [],
                recent30d: [],
                error: null,
              }),
              lifetime,
            },
          }));
        })
        .catch(() => undefined);
    }

    return () => {
      cancelled = true;
    };
  }, [matchData?.matchId]);

  useEffect(() => {
    if (!matchData) return;

    const buildTeam = (faction: 'faction1' | 'faction2'): LobbyTeam => ({
      faction,
      name: matchData.teams[faction].name,
      players: matchData.teams[faction].players.map(
        (rp) =>
          playersById[rp.id] ?? {
            rosterId: rp.id,
            rosterNickname: rp.nickname,
            rosterAvatar: rp.avatar,
            rosterLevel: rp.level,
            profile: null,
            lifetime: null,
            recent: [],
            recent30d: [],
            error: null,
          },
      ),
    });

    const teams: LobbyTeam[] = [buildTeam('faction1'), buildTeam('faction2')];
    const myTeamIdx = teams.findIndex((tm) => tm.players.some((p) => p.rosterId === myPlayerId));
    const hasMyTeam = myTeamIdx >= 0;
    const myTeamPlayers = hasMyTeam ? teams[myTeamIdx].players : (teams[0]?.players ?? []);
    const enemyTeamPlayers = hasMyTeam ? (teams[1 - myTeamIdx]?.players ?? []) : (teams[1]?.players ?? []);

    const getPlayerRelation = (rosterId: string): 'me' | 'teammate' | 'rival' | 'other' => {
      if (!hasMyTeam) return 'other';
      if (rosterId === myPlayerId) return 'me';
      return myTeamPlayers.some((mp) => mp.rosterId === rosterId) ? 'teammate' : 'rival';
    };

    const poolMaps =
      matchData.mapPool && matchData.mapPool.length > 0
        ? matchData.mapPool
        : matchData.map
          ? [matchData.map]
          : COMPETITIVE_POOL;

    const applyInjection = () => {
      if (isOnScoreboardTab()) {
        cleanupAllInjected();
        return;
      }

      const matchedByPlayerId = new Map<string, HTMLElement>();

      for (const team of teams) {
        for (const p of team.players) {
          const nicks = [p.profile?.nickname, p.rosterNickname].filter((n): n is string => !!n);
          for (const nick of nicks) {
            const card = findPlayerCardForNickname(nick);
            if (card) {
              matchedByPlayerId.set(p.rosterId, card);
              injectIntoCard(card, p, !loadedIds.has(p.rosterId));
              injectEncounterSwords(card, p, getPlayerRelation(p.rosterId), encountersById[p.rosterId], encLoading);
              break;
            }
          }
        }
      }

      for (const team of teams) {
        resolveUnmatchedBySiblingCards(
          team.players,
          matchedByPlayerId,
          encountersById,
          encLoading,
          loadedIds,
          getPlayerRelation,
        );
      }

      if (!isFinished) {
        const mapsToScan = new Set<string>([...poolMaps, ...COMPETITIVE_POOL]);
        for (const mapKey of mapsToScan) {
          if (!isCompetitiveMap(mapKey)) continue;
          const mapCard = findMapCardForKey(mapKey);
          if (!mapCard) continue;
          const myStats = computeTeamMap30d(myTeamPlayers, mapKey);
          const enemyStats = computeTeamMap30d(enemyTeamPlayers, mapKey);
          const html = buildMapVetoHtml(mapKey, myStats, enemyStats, hasMyTeam);
          injectMapVetoStats(mapCard, mapKey, html);
        }
      } else {
        document.querySelectorAll(`[${MAP_HOST_ATTR}]`).forEach((el) => el.remove());
      }
    };

    applyInjection();
    let mutTimer: ReturnType<typeof setTimeout> | null = null;
    const obs = new MutationObserver(() => {
      if (mutTimer) return;
      mutTimer = setTimeout(() => {
        mutTimer = null;
        applyInjection();
      }, 45);
    });
    if (document.body) {
      obs.observe(document.body, { childList: true, subtree: true });
    }
    const interval = setInterval(() => {
      applyInjection();
      setTick((n) => n + 1);
    }, 250);

    return () => {
      obs.disconnect();
      clearInterval(interval);
      if (mutTimer) clearTimeout(mutTimer);
    };
  }, [matchData, isFinished, playersById, loadedIds, encountersById, encLoading, myPlayerId]);

  useEffect(() => {
    return () => {
      cleanupAllInjected();
    };
  }, []);

  return null;
}
