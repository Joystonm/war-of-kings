import { useEffect, useRef, type ReactNode } from 'react';
import { audio } from '../audio/audio.ts';
import { DEFAULT_SETTINGS, useGameStore } from '../game/gameState.ts';
import type { GraphicsQuality, PieceType } from '../game/types.ts';
import { PIECE_GLYPHS, PIECE_LORE, PIECE_NAMES } from '../game/types.ts';
import { CloseIcon } from './icons.tsx';
import { useUiStore, type ModalKind } from './uiState.ts';

function ModalShell({ eyebrow, title, children, footer, onClose }: { eyebrow: string; title: string; children: ReactNode; footer?: ReactNode; onClose: () => void }) {
  const closeRef = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    closeRef.current?.focus();
  }, []);
  return (
    <div
      className="overlay"
      role="dialog"
      aria-modal="true"
      aria-label={title}
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) onClose();
      }}
    >
      <div className="panel">
        <div className="panel-head">
          <div>
            <span className="panel-eyebrow">{eyebrow}</span>
            <h2 className="panel-title">{title}</h2>
          </div>
          <button ref={closeRef} type="button" className="panel-close" onClick={onClose} aria-label="Close">
            <CloseIcon size={18} />
          </button>
        </div>
        <div className="panel-body">{children}</div>
        {footer ? <div className="panel-foot">{footer}</div> : null}
      </div>
    </div>
  );
}

const CLASS_ROWS: { type: PieceType; moves: string }[] = [
  { type: 'p', moves: 'Advances one square (two from its first rank); captures diagonally. Promotes on the last rank. Also captures en passant.' },
  { type: 'n', moves: 'Leaps in an L: two squares one way, then one square across. The only warrior that jumps over others.' },
  { type: 'b', moves: 'Strikes along diagonals as far as the field is clear. Always stays on its starting colour.' },
  { type: 'r', moves: 'Rolls along ranks and files as far as the path is clear. Joins the king in castling.' },
  { type: 'q', moves: 'Moves any distance along ranks, files or diagonals. The most powerful warrior on the field.' },
  { type: 'k', moves: 'One square in any direction. May castle once with a rook. If the king cannot escape check, the battle is lost.' },
];

function HowToPlay() {
  return (
    <>
      <p className="howto-lead">
        <em>White moves first.</em> Select a warrior to see where it can go, then select a highlighted square — or drag straight onto it — to command the
        move. Every move is decided by the rules of chess; the battle you witness is the telling of it.
      </p>

      <section className="howto-section">
        <h3>Three Ways to Play</h3>
        <ul className="howto-list">
          <li>
            <strong>Play.</strong> Two commanders share one device on the same board, taking turns as White and Black.
          </li>
          <li>
            <strong>Solo.</strong> Battle the war engine alone and choose its strength — <em>Low</em> (sees one move ahead), <em>Medium</em> (two moves ahead,
            punishes loose pieces) or <em>Expert</em> (deep search, ruthless about material and mates). You may command White or Black; Undo rewinds both
            your move and the bot&apos;s reply.
          </li>
          <li>
            <strong>Lobby.</strong> Play a friend on another device. The host creates a lobby and shares its 6-character code (or invite link); the guest
            enters the code. The host commands White and the guest commands Black. Moves are validated by the rules on both sides, and when the battle ends
            either side can offer a rematch.
          </li>
        </ul>
      </section>

      <section className="howto-section">
        <h3>The Six Classes</h3>
        <div className="howto-classes">
          {CLASS_ROWS.map(({ type, moves }) => (
            <div className="howto-class" key={type}>
              <span className="g">{PIECE_GLYPHS[type].w}</span>
              <div>
                <strong>
                  {PIECE_NAMES[type]} · {type === 'p' ? 'Pawn' : type === 'n' ? 'Knight' : type === 'b' ? 'Bishop' : type === 'r' ? 'Rook' : type === 'q' ? 'Queen' : 'King'}
                </strong>
                <span>{moves}</span>
                <span style={{ fontStyle: 'italic', opacity: 0.8 }}>{PIECE_LORE[type]}</span>
              </div>
            </div>
          ))}
        </div>
      </section>

      <section className="howto-section">
        <h3>Special Orders</h3>
        <ul className="howto-list">
          <li>
            <strong>Castling.</strong> With king and rook unmoved and the path clear, move the king two squares toward the rook; the rook leaps to the far side. Not
            possible out of, through, or into check.
          </li>
          <li>
            <strong>En passant.</strong> A pawn that advances two squares beside an enemy pawn can be captured as if it had moved only one — but only immediately.
          </li>
          <li>
            <strong>Promotion.</strong> A pawn reaching the last rank becomes a Royal Commander (Queen), Siege Guardian (Rook), Battle Cleric (Bishop) or Cavalry
            (Knight). You choose.
          </li>
          <li>
            <strong>Check &amp; Checkmate.</strong> A king under attack is in check and must be saved. If no legal move can save it, checkmate ends the battle.
          </li>
          <li>
            <strong>Draws.</strong> Stalemate, insufficient material, threefold repetition and the fifty-move rule all end the battle in a draw.
          </li>
        </ul>
      </section>

      <section className="howto-section">
        <h3>Controls</h3>
        <div className="howto-keys">
          <span>
            <kbd>Click</kbd> select / move
          </span>
          <span>
            <kbd>Drag</kbd> move to a square
          </span>
          <span>
            <kbd>U</kbd> undo
          </span>
          <span>
            <kbd>R</kbd> restart
          </span>
          <span>
            <kbd>1</kbd>
            <kbd>2</kbd>
            <kbd>3</kbd> camera presets
          </span>
          <span>
            <kbd>M</kbd> mute / unmute
          </span>
          <span>
            <kbd>Esc</kbd> cancel / deselect
          </span>
        </div>
        <ul className="howto-list" style={{ marginTop: '0.8rem' }}>
          <li>In Board View, drag to orbit the camera and scroll to zoom within the battlefield limits.</li>
          <li>Captures cut to Combat View for a cinematic duel; checkmate plays a royal-defeat sequence before the victory screen. Turn Cinematics off in Settings for faster play.</li>
          <li>Undo and selection are locked while a battle sequence is playing, so rapid clicks can never corrupt the position.</li>
          <li>In Solo and Lobby battles only your own army can be moved. Undo is available in Solo (and in local Play), not in online Lobby matches.</li>
        </ul>
      </section>
    </>
  );
}

function Toggle({ checked, onChange, label }: { checked: boolean; onChange: (v: boolean) => void; label: string }) {
  return <button type="button" className="toggle" role="switch" aria-checked={checked} aria-label={label} onClick={() => onChange(!checked)} />;
}

function SettingRow({ name, desc, children }: { name: string; desc: string; children: ReactNode }) {
  return (
    <div className="setting-row">
      <div className="setting-info">
        <span className="setting-name">{name}</span>
        <span className="setting-desc">{desc}</span>
      </div>
      {children}
    </div>
  );
}

function VolumeSlider({ value, onChange, label }: { value: number; onChange: (v: number) => void; label: string }) {
  const pct = Math.round(value * 100);
  return (
    <div className="slider-wrap">
      <input
        className="slider"
        type="range"
        min={0}
        max={100}
        step={1}
        value={pct}
        aria-label={label}
        style={{ '--fill': `${pct}%` } as React.CSSProperties}
        onChange={(e) => onChange(Number(e.target.value) / 100)}
      />
      <output>{pct}%</output>
    </div>
  );
}

const QUALITIES: { id: GraphicsQuality; label: string }[] = [
  { id: 'low', label: 'Low' },
  { id: 'medium', label: 'Medium' },
  { id: 'high', label: 'High' },
];

function Settings() {
  const settings = useGameStore((s) => s.settings);
  const setSetting = useGameStore((s) => s.setSetting);

  return (
    <>
      <SettingRow name="Sound effects" desc="Clashes, footsteps, horns and the roar of battle.">
        <Toggle label="Sound effects" checked={settings.sound} onChange={(v) => setSetting('sound', v)} />
      </SettingRow>
      <SettingRow name="Music" desc="Original procedural score: a menu lament and a war-drum pulse.">
        <Toggle label="Music" checked={settings.music} onChange={(v) => setSetting('music', v)} />
      </SettingRow>
      <SettingRow name="Effects volume" desc="Battle cues and interface clicks.">
        <VolumeSlider label="Effects volume" value={settings.sfxVolume} onChange={(v) => setSetting('sfxVolume', v)} />
      </SettingRow>
      <SettingRow name="Music volume" desc="Score and ambience level.">
        <VolumeSlider label="Music volume" value={settings.musicVolume} onChange={(v) => setSetting('musicVolume', v)} />
      </SettingRow>
      <SettingRow name="Cinematics" desc="Combat camera and full-length battle sequences. Off plays them at 2.6× speed in Board View.">
        <Toggle label="Cinematics" checked={settings.cinematics} onChange={(v) => setSetting('cinematics', v)} />
      </SettingRow>
      <SettingRow name="Legal move hints" desc="Glowing markers on every square the selected warrior can reach.">
        <Toggle label="Legal move hints" checked={settings.showHints} onChange={(v) => setSetting('showHints', v)} />
      </SettingRow>
      <SettingRow name="Board coordinates" desc="Engraved files and ranks around the stone frame.">
        <Toggle label="Board coordinates" checked={settings.boardLabels} onChange={(v) => setSetting('boardLabels', v)} />
      </SettingRow>
      <SettingRow name="Graphics quality" desc="Shadows, antialiasing and particle density. Adapts automatically if frame rate drops.">
        <div className="segmented" role="group" aria-label="Graphics quality">
          {QUALITIES.map((q) => (
            <button key={q.id} type="button" aria-pressed={settings.quality === q.id} onClick={() => setSetting('quality', q.id)}>
              {q.label}
            </button>
          ))}
        </div>
      </SettingRow>
      <div style={{ marginTop: '1.1rem', display: 'flex', justifyContent: 'flex-end' }}>
        <button
          type="button"
          className="btn btn-ghost btn-sm"
          onClick={() => {
            (Object.keys(DEFAULT_SETTINGS) as (keyof typeof DEFAULT_SETTINGS)[]).forEach((key) => {
              (setSetting as (k: keyof typeof DEFAULT_SETTINGS, v: unknown) => void)(key, DEFAULT_SETTINGS[key]);
            });
          }}
        >
          Restore defaults
        </button>
      </div>
    </>
  );
}

function Credits() {
  return (
    <>
      <p className="credits-lead">“Every Move Is a Battle. Every Piece Is a Warrior.”</p>
      <div className="credit-grid">
        <div className="credit-card">
          <h4>3D Warriors</h4>
          <p>
            <strong>Tripo3D</strong> — character models generated through the Tripo3D MCP tools and integrated as meshopt-compressed GLB assets. One model per
            class, reused for both armies with a runtime material variant for Black.
          </p>
        </div>
        <div className="credit-card">
          <h4>Key Art &amp; Menu</h4>
          <p>
            <strong>GMI Cloud</strong> — original key art generated for the main menu within a strict image-generation budget.
          </p>
        </div>
        <div className="credit-card">
          <h4>Rules Engine</h4>
          <p>
            <strong>chess.js</strong> by Jeff Hlywa (BSD-2-Clause) is the single authority on legal moves, check, checkmate, castling, en passant, promotion and
            draws.
          </p>
        </div>
        <div className="credit-card">
          <h4>Rendering</h4>
          <p>
            <strong>Three.js</strong>, <strong>React Three Fiber</strong>, <strong>Drei</strong> and <strong>React</strong> with <strong>Zustand</strong> for state.
            Stone, cloth, fire and sky are procedural.
          </p>
        </div>
        <div className="credit-card">
          <h4>Audio</h4>
          <p>
            <strong>100% original</strong> — every sound, ambience and musical phrase is synthesised at runtime with the Web Audio API. No samples, no third-party
            recordings, no copyrighted music.
          </p>
        </div>
        <div className="credit-card">
          <h4>Typography</h4>
          <p>
            <strong>Cinzel</strong> and <strong>Cormorant Garamond</strong> by Natanael Gama and Christian Thalmann, served via Fontsource under the SIL Open Font
            License.
          </p>
        </div>
      </div>
      <p className="credits-fine">
        WAR OF KINGS is a browser-based 3D chess game. Classic chess rules are unchanged; every cinematic is a display layer driven by the authoritative engine
        state. Build v1.0.
      </p>
    </>
  );
}

const META: Record<Exclude<ModalKind, null>, { eyebrow: string; title: string }> = {
  howto: { eyebrow: 'Field manual', title: 'How to Play' },
  settings: { eyebrow: 'Command preferences', title: 'Settings' },
  credits: { eyebrow: 'Those who forged the realm', title: 'Credits' },
};

export function ModalHost() {
  const modal = useUiStore((s) => s.modal);
  const closeModal = useUiStore((s) => s.closeModal);

  useEffect(() => {
    if (!modal) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault();
        closeModal();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [modal, closeModal]);

  if (!modal) return null;
  const meta = META[modal];
  const close = () => {
    audio.play('click', { volume: 0.6 });
    closeModal();
  };

  return (
    <ModalShell
      eyebrow={meta.eyebrow}
      title={meta.title}
      onClose={close}
      footer={
        <button type="button" className="btn btn-gold btn-sm" onClick={close}>
          {modal === 'howto' ? 'To Battle' : 'Done'}
        </button>
      }
    >
      {modal === 'howto' ? <HowToPlay /> : modal === 'settings' ? <Settings /> : <Credits />}
    </ModalShell>
  );
}
