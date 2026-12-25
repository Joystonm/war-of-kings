import { useMemo } from 'react';
import { audio } from '../audio/audio.ts';
import { useGameStore } from '../game/gameState.ts';
import { BookIcon, CrownIcon, SettingsIcon, ShieldIcon, SwordIcon } from './icons.tsx';
import { MenuPanelHost } from './MenuPanels.tsx';
import { useUiStore } from './uiState.ts';

function Embers() {
  const embers = useMemo(() => {
    // Deterministic pseudo-random layout so the menu looks the same every load.
    const items: { x: number; s: number; d: number; dl: number; dx: number; o: number }[] = [];
    let seed = 1337;
    const rnd = () => {
      seed = (seed * 16807) % 2147483647;
      return seed / 2147483647;
    };
    for (let i = 0; i < 22; i++) {
      items.push({
        x: 4 + rnd() * 92,
        s: 2 + rnd() * 4,
        d: 9 + rnd() * 12,
        dl: -rnd() * 20,
        dx: (rnd() - 0.5) * 160,
        o: 0.35 + rnd() * 0.5,
      });
    }
    return items;
  }, []);
  return (
    <div className="menu-embers" aria-hidden="true">
      {embers.map((e, i) => (
        <span
          key={i}
          style={
            {
              '--x': `${e.x}%`,
              '--s': `${e.s}px`,
              '--d': `${e.d}s`,
              '--dl': `${e.dl}s`,
              '--dx': `${e.dx}px`,
              '--o': e.o,
            } as React.CSSProperties
          }
        />
      ))}
    </div>
  );
}

export function MainMenu() {
  const startGame = useGameStore((s) => s.startGame);
  const openModal = useUiStore((s) => s.openModal);
  const panel = useUiStore((s) => s.panel);
  const openPanel = useUiStore((s) => s.openPanel);

  const handlePlay = () => {
    void audio.unlock();
    audio.play('click', { volume: 0.8 });
    startGame();
  };

  const open = (kind: 'howto' | 'settings' | 'credits') => {
    void audio.unlock();
    audio.play('click', { volume: 0.6 });
    openModal(kind);
  };

  const openModePanel = (kind: 'solo' | 'lobby') => {
    void audio.unlock();
    audio.play('click', { volume: 0.6 });
    openPanel(kind);
  };

  return (
    <div className="menu" role="dialog" aria-label="Main menu">
      <div className="menu-art" style={{ backgroundImage: "url('/assets/images/key-art.jpg')" }} />
      <div className="menu-shade" />
      <div className="menu-grain" />
      <Embers />

      <div className="menu-panel" data-panel={panel ?? 'main'}>
        {panel ? (
          <MenuPanelHost />
        ) : (
          <>
            <p className="menu-eyebrow">A Cinematic Medieval Chess Saga</p>
            <h1 className="menu-title">
              <span>War</span>
              <span className="menu-title-of">of</span>
              <span>Kings</span>
            </h1>
            <div className="menu-rule" />
            <p className="menu-tagline">Every Move Is a Battle. Every Piece Is a Warrior.</p>

            <nav className="menu-nav" aria-label="Main actions">
              <button type="button" className="menu-item menu-item-primary" style={{ '--i': 0 } as React.CSSProperties} onClick={handlePlay}>
                <CrownIcon size={22} />
                <span>Play</span>
                <em>Two players · one device</em>
              </button>
              <button type="button" className="menu-item" data-mode="solo" style={{ '--i': 1 } as React.CSSProperties} onClick={() => openModePanel('solo')}>
                <SwordIcon size={20} />
                <span>Solo</span>
                <em>Battle the bot · Low / Medium / Expert</em>
              </button>
              <button type="button" className="menu-item" data-mode="lobby" style={{ '--i': 2 } as React.CSSProperties} onClick={() => openModePanel('lobby')}>
                <CrownIcon size={20} />
                <span>Lobby</span>
                <em>Play a friend online · join with a code</em>
              </button>
              <button type="button" className="menu-item" style={{ '--i': 3 } as React.CSSProperties} onClick={() => open('howto')}>
                <BookIcon size={20} />
                <span>How to Play</span>
                <em>The six classes &amp; the rules</em>
              </button>
              <button type="button" className="menu-item" style={{ '--i': 4 } as React.CSSProperties} onClick={() => open('settings')}>
                <SettingsIcon size={20} />
                <span>Settings</span>
                <em>Audio, camera, graphics</em>
              </button>
              <button type="button" className="menu-item" style={{ '--i': 5 } as React.CSSProperties} onClick={() => open('credits')}>
                <ShieldIcon size={20} />
                <span>Credits</span>
                <em>Those who forged the realm</em>
              </button>
            </nav>

            <p className="menu-foot">
              Two armies. One board. The rules of chess, forged in steel. <span>v1.0</span>
            </p>
          </>
        )}
      </div>

      <p className="menu-corner-credit">3D warriors forged with Tripo3D · Key art by GMI Cloud</p>
    </div>
  );
}
