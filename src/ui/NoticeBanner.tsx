import { useEffect } from 'react';
import { useGameStore } from '../game/gameState.ts';
import { timeControl } from '../scene/timeControl.ts';

/**
 * The CHECK / CHECKMATE / PROMOTION / STALEMATE banner. Transient notices clear
 * themselves; checkmate, stalemate and draw notices persist behind the victory screen.
 */
export function NoticeBanner() {
  const notice = useGameStore((s) => s.notice);
  const clearNotice = useGameStore((s) => s.clearNotice);
  const phase = useGameStore((s) => s.phase);
  const activeSequence = useGameStore((s) => s.activeSequence);

  const transient = notice && (notice.kind === 'check' || notice.kind === 'promotion' || notice.kind === 'info');

  // A transient banner is held while a battle cinematic plays, then shown for its full duration
  // once the camera is back (otherwise a checking capture would spend its banner behind the action).
  useEffect(() => {
    if (!notice || !transient || activeSequence) return undefined;
    const base = notice.kind === 'check' ? 2000 : 2300;
    const ms = base / Math.max(0.25, timeControl.scale);
    const timer = window.setTimeout(() => clearNotice(notice.id), ms);
    return () => window.clearTimeout(timer);
  }, [notice, transient, activeSequence, clearNotice]);

  if (!notice || phase === 'menu') return null;
  if (transient && activeSequence) return null;
  // Hold game-ending banners until the cinematic finishes and the victory card takes over.
  if ((notice.kind === 'checkmate' || notice.kind === 'stalemate' || notice.kind === 'draw') && (activeSequence || phase !== 'gameover')) {
    return null;
  }

  return (
    <div className="notice" data-kind={notice.kind} role="status" aria-live="assertive" key={notice.id}>
      <span className="notice-text">{notice.text}</span>
      <div className="notice-line" />
      {notice.detail ? <span className="notice-detail">{notice.detail}</span> : null}
    </div>
  );
}
