import { CrownIcon } from './icons.tsx';

interface LoadingScreenProps {
  leaving: boolean;
  loaded: number;
  total: number;
  current: string;
  glbCount: number;
  placeholderCount: number;
}

export function LoadingScreen({ leaving, loaded, total, current, glbCount, placeholderCount }: LoadingScreenProps) {
  const pct = total > 0 ? Math.round((loaded / total) * 100) : 0;
  return (
    <div className={`loading${leaving ? ' leaving' : ''}`} role="status" aria-live="polite">
      <div className="loading-inner">
        <div className="loading-crest">
          <CrownIcon size={58} strokeWidth={1.2} />
        </div>
        <h1 className="loading-title">War of Kings</h1>
        <p className="loading-sub">Every Move Is a Battle. Every Piece Is a Warrior.</p>
        <div className="loading-bar" aria-hidden="true">
          <span style={{ '--p': `${pct}%` } as React.CSSProperties} />
        </div>
        <p className="loading-status">{loaded >= total ? 'The armies stand ready' : `${current} · ${loaded}/${total}`}</p>
        <p className="loading-note">
          {loaded >= total
            ? glbCount > 0
              ? `${glbCount} Tripo3D warrior${glbCount === 1 ? '' : 's'} on the field${placeholderCount > 0 ? `, ${placeholderCount} awaiting download` : ''}.`
              : 'Preparing the battlefield.'
            : 'Lighting the braziers and raising the banners…'}
        </p>
      </div>
    </div>
  );
}
