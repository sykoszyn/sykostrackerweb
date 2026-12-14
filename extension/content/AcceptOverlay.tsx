import { useEffect, useRef, useState } from 'react';
import { rpc } from '@shared/rpc';
import type { AutoAcceptSettings } from '@shared/types/settings';
import { beep, findAcceptButton, safeClick, watchMatchFound } from './auto-accept';
import { t } from '@shared/i18n';

/**
 * Match-found handling.
 *
 *  - Auto Accept ON (enabled + acknowledged): sets `data-sykos-aa="1"` on
 *    `document.documentElement` so the MAIN-world `page-hook.js` receives
 *    the flag across Chrome MV3's isolated/main world boundary, and triggers
 *    throttled accept clicks without spamming FACEIT's ready-check endpoint.
 *  - Auto Accept OFF: never clicks; shows a small reminder (and, if enabled,
 *    a system notification + sound) so the user can accept by hand.
 */
export function AcceptOverlay({ settings }: { settings: AutoAcceptSettings }) {
  const [manual, setManual] = useState(false);
  const cfg = useRef(settings);
  const lastClickAt = useRef(0);

  useEffect(() => {
    cfg.current = settings;
    const enabled = Boolean(settings.enabled && settings.acknowledged);
    if (enabled) {
      setManual(false);
      document.documentElement.setAttribute('data-sykos-aa', '1');
      try {
        window.localStorage.setItem('sykos.aa', '1');
      } catch {
        /* ignore */
      }
      window.dispatchEvent(new Event('sykos:scan-accept-main'));
    } else {
      document.documentElement.removeAttribute('data-sykos-aa');
      try {
        window.localStorage.removeItem('sykos.aa');
      } catch {
        /* ignore */
      }
    }
  }, [settings]);

  useEffect(() => {
    const triggerAutoAccept = (hintBtn?: HTMLElement | null) => {
      if (!cfg.current.enabled || !cfg.current.acknowledged) return;
      const now = Date.now();
      if (now - lastClickAt.current < 1500) return;

      document.documentElement.setAttribute('data-sykos-aa', '1');
      const liveBtn = findAcceptButton(document) ?? hintBtn;
      if (liveBtn && liveBtn.isConnected) {
        lastClickAt.current = now;
        safeClick(document, liveBtn);
        window.dispatchEvent(new Event('sykos:scan-accept-main'));
      }
    };

    const sweep = setInterval(() => {
      if (!cfg.current.enabled || !cfg.current.acknowledged) return;
      triggerAutoAccept();
    }, 350);

    const stop = watchMatchFound(document, {
      onFound(btn) {
        const s = cfg.current;
        if (s.enabled && s.acknowledged) {
          triggerAutoAccept(btn);
          return;
        }
        setManual(true);
        if (s.sound) beep();
        void rpc('notify.matchFound', { accepted: false }).catch(() => undefined);
      },
      onGone() {
        setManual(false);
        lastClickAt.current = 0;
      },
    });

    return () => {
      clearInterval(sweep);
      stop();
    };
  }, []);

  if (!manual) return null;

  return (
    <div role="status" aria-live="assertive" className="pointer-events-auto fixed left-1/2 top-5 z-[2147483647] w-[340px] -translate-x-1/2">
      <div className="st-card animate-rise overflow-hidden border-ember-500/40 p-4 shadow-2xl">
        <div className="absolute inset-x-0 top-0 h-0.5 bg-gradient-to-r from-ember-500 to-blood-500" />
        <div className="st-label !text-ember-300">SykosTracker</div>
        <div className="font-display text-[20px] font-bold uppercase">{t('aa.foundManual')}</div>
        <div className="text-[12px] text-fog-400">{t('aa.manualSub')}</div>
      </div>
    </div>
  );
}
