import { useEffect, useMemo, useState } from 'react';
import { audio } from '../audio/audio.ts';
import { BOT_LEVEL_ORDER, BOT_LEVELS } from '../engine/chessBot.ts';
import { useGameStore } from '../game/gameState.ts';
import type { BotLevel, PieceColor } from '../game/types.ts';
import { cancelLobby, createLobby, joinLobby, setJoinCode, useLobbyStore } from '../net/lobby.ts';
import { ChevronIcon, CloseIcon, CrownIcon, ShieldIcon, SwordIcon } from './icons.tsx';
import { useUiStore, type MenuPanel } from './uiState.ts';

function click() {
  void audio.unlock();
  audio.play('click', { volume: 0.6 });
}

function PanelFrame({ eyebrow, title, children, onBack }: { eyebrow: string; title: string; children: React.ReactNode; onBack?: () => void }) {
  return (
    <section className="mpanel" aria-label={title}>
      <div className="mpanel-head">
        <div>
          <span className="menu-eyebrow">{eyebrow}</span>
          <h2 className="mpanel-title">{title}</h2>
        </div>
        {onBack ? (
          <button type="button" className="mpanel-back" onClick={onBack} aria-label="Back to main menu">
            <ChevronIcon size={16} />
            <span>Back</span>
          </button>
        ) : null}
      </div>
      {children}
    </section>
  );
}

// ---------------------------------------------------------------------------
// Solo — battle the bot
// ---------------------------------------------------------------------------

const LEVEL_GLYPH: Record<BotLevel, string> = { low: '♟', medium: '♞', expert: '♛' };
const LEVEL_KEY = 'war-of-kings-bot-level-v1';

function loadLevel(): BotLevel {
  try {
    const raw = localStorage.getItem(LEVEL_KEY);
    if (raw === 'low' || raw === 'medium' || raw === 'expert') return raw;
  } catch {
    // ignore
  }
  return 'medium';
}

export function SoloPanel() {
  const startSolo = useGameStore((s) => s.startSolo);
  const closePanel = useUiStore((s) => s.closePanel);
  const [level, setLevel] = useState<BotLevel>(loadLevel);
  const [color, setColor] = useState<PieceColor>('w');

  const spec = BOT_LEVELS[level];

  const begin = () => {
    click();
    try {
      localStorage.setItem(LEVEL_KEY, level);
    } catch {
      // ignore
    }
    startSolo(level, color);
  };

  return (
    <PanelFrame
      eyebrow="Single player"
      title="Solo Campaign"
      onBack={() => {
        click();
        closePanel();
      }}
    >
      <p className="mpanel-lead">
        Face the war engine alone. Pick how hard it fights — and whether you command White or Black.
      </p>

      <div className="bot-levels" role="radiogroup" aria-label="Bot difficulty">
        {BOT_LEVEL_ORDER.map((id) => {
          const info = BOT_LEVELS[id];
          const active = id === level;
          const think = info.maxDepth <= 1 ? '1 move ahead' : `${info.maxDepth} moves ahead`;
          return (
            <button
              key={id}
              type="button"
              role="radio"
              aria-checked={active}
              className="bot-level"
              data-active={active}
              onClick={() => {
                click();
                setLevel(id);
              }}
            >
              <span className="bot-level-glyph" aria-hidden="true">
                {LEVEL_GLYPH[id]}
              </span>
              <span className="bot-level-text">
                <strong>{info.label}</strong>
                <em>{info.blurb}</em>
              </span>
              <span className="bot-level-meta">{info.maxDepth <= 1 ? '1 move ahead' : `${info.maxDepth} moves ahead`}</span>
            </button>
          );
        })}
      </div>

      <div className="mpanel-row">
        <span className="mpanel-label">Your army</span>
        <div className="segmented" role="group" aria-label="Choose your colour">
          <button
            type="button"
            aria-pressed={color === 'w'}
            onClick={() => {
              click();
              setColor('w');
            }}
          >
            White
          </button>
          <button
            type="button"
            aria-pressed={color === 'b'}
            onClick={() => {
              click();
              setColor('b');
            }}
          >
            Black
          </button>
        </div>
      </div>

      <div className="mpanel-actions">
        <button type="button" className="btn btn-gold btn-lg mpanel-cta" onClick={begin}>
          <SwordIcon size={18} />
          <span>Begin Battle vs {spec.label}</span>
        </button>
      </div>
      <p className="mpanel-note">Undo rewinds both your move and the bot&apos;s reply. Press R to start a new battle.</p>
    </PanelFrame>
  );
}

// ---------------------------------------------------------------------------
// Lobby — play a friend online with a room code
// ---------------------------------------------------------------------------

const NAME_KEY = 'war-of-kings-callsign-v1';
const RESUME_KEY = 'war-of-kings-lobby-resume-v1';

function loadName(): string {
  try {
    return localStorage.getItem(NAME_KEY) || '';
  } catch {
    return '';
  }
}

function saveName(name: string): void {
  try {
    localStorage.setItem(NAME_KEY, name);
  } catch {
    // ignore
  }
}

function useCopy(): [string | null, (text: string, label: string) => void] {
  const [copied, setCopied] = useState<string | null>(null);
  useEffect(() => {
    if (!copied) return undefined;
    const t = window.setTimeout(() => setCopied(null), 1800);
    return () => window.clearTimeout(t);
  }, [copied]);
  const copy = (text: string, label: string) => {
    const done = () => setCopied(label);
    try {
      if (navigator.clipboard && window.isSecureContext) {
        void navigator.clipboard.writeText(text).then(done, () => fallbackCopy(text, done));
      } else {
        fallbackCopy(text, done);
      }
    } catch {
      fallbackCopy(text, done);
    }
  };
  return [copied, copy];
}

function fallbackCopy(text: string, done: () => void): void {
  try {
    const area = document.createElement('textarea');
    area.value = text;
    area.style.position = 'fixed';
    area.style.opacity = '0';
    document.body.appendChild(area);
    area.select();
    document.execCommand('copy');
    document.body.removeChild(area);
    done();
  } catch {
    // Clipboard unavailable: the code is still visible on screen to type manually.
  }
}

const BROKER_LABEL: Record<string, string> = {
  idle: 'Offline',
  connecting: 'Connecting…',
  connected: 'Relay online',
  reconnecting: 'Reconnecting…',
  offline: 'Relay unreachable',
};

function RelayBadge() {
  const broker = useLobbyStore((s) => s.broker);
  const live = broker === 'connected';
  return (
    <span className="relay-badge" data-live={live} data-broker={broker} title="Connection to the online relay">
      <i aria-hidden="true" />
      {BROKER_LABEL[broker] ?? broker}
    </span>
  );
}

export function LobbyPanel() {
  const phase = useLobbyStore((s) => s.phase);
  const role = useLobbyStore((s) => s.role);
  const code = useLobbyStore((s) => s.code);
  const shareUrl = useLobbyStore((s) => s.shareUrl);
  const error = useLobbyStore((s) => s.error);
  const joinCode = useLobbyStore((s) => s.joinCode);
  const peerName = useLobbyStore((s) => s.peerName);
  const closePanel = useUiStore((s) => s.closePanel);
  const [name, setName] = useState(loadName);
  const [copied, copy] = useCopy();

  const back = () => {
    click();
    if (phase === 'idle' || phase === 'error' || phase === 'ended') resetPanel();
    else cancelLobby();
    closePanel();
  };

  const resetPanel = () => {
    useLobbyStore.setState({ phase: 'idle', error: null, role: null, code: null, shareUrl: null, room: null, peerName: null });
  };

  const startHost = () => {
    click();
    const clean = name.trim();
    saveName(clean);
    createLobby(clean);
  };

  const startJoin = () => {
    click();
    const clean = name.trim();
    saveName(clean);
    joinLobby(joinCode, clean);
  };

  const onCodeInput = (value: string) => {
    setJoinCode(value);
  };

  const head = (
    <div className="mpanel-head">
      <div>
        <span className="menu-eyebrow">Online · two players</span>
        <h2 className="mpanel-title">Lobby</h2>
      </div>
      <button type="button" className="mpanel-back" onClick={back} aria-label="Back to main menu">
        <ChevronIcon size={16} />
        <span>Back</span>
      </button>
    </div>
  );

  // ---- Host waiting for an opponent --------------------------------------
  if ((phase === 'waiting' || phase === 'connecting') && role === 'host' && code) {
    return (
      <section className="mpanel" aria-label="Lobby">
        {head}
        <p className="mpanel-lead">Your lobby is open. Share the code with your opponent — you command White.</p>
        <div className="lobby-code" data-testid="lobby-code" aria-label={`Lobby code ${code.split('').join(' ')}`}>
          {code.split('').map((ch, i) => (
            <span key={i}>{ch}</span>
          ))}
        </div>
        <div className="lobby-copy-row">
          <button type="button" className="btn btn-ghost btn-sm" onClick={() => copy(code, 'code')}>
            {copied === 'code' ? 'Copied!' : 'Copy code'}
          </button>
          {shareUrl ? (
            <button type="button" className="btn btn-ghost btn-sm" onClick={() => copy(shareUrl, 'link')}>
              {copied === 'link' ? 'Link copied!' : 'Copy invite link'}
            </button>
          ) : null}
        </div>
        <div className="lobby-wait" role="status" aria-live="polite">
          <span className="spinner" aria-hidden="true" />
          <span>{phase === 'connecting' ? 'Opening the lobby…' : 'Waiting for an opponent to enter the code…'}</span>
        </div>
        <div className="lobby-relay">
          <RelayBadge />
        </div>
        <div className="mpanel-actions">
          <button
            type="button"
            className="btn btn-ghost"
            onClick={() => {
              click();
              cancelLobby();
            }}
          >
            <CloseIcon size={16} />
            <span>Close lobby</span>
          </button>
        </div>
      </section>
    );
  }

  // ---- Guest knocking on a lobby -----------------------------------------
  if (phase === 'joining' && role === 'guest') {
    return (
      <section className="mpanel" aria-label="Lobby">
        {head}
        <div className="lobby-wait" role="status" aria-live="polite">
          <span className="spinner" aria-hidden="true" />
          <span>
            Looking for lobby <strong>{code}</strong>…
          </span>
        </div>
        <div className="lobby-relay">
          <RelayBadge />
        </div>
        <div className="mpanel-actions">
          <button
            type="button"
            className="btn btn-ghost"
            onClick={() => {
              click();
              cancelLobby();
              resetPanel();
            }}
          >
            <CloseIcon size={16} />
            <span>Cancel</span>
          </button>
        </div>
      </section>
    );
  }

  // ---- Error -------------------------------------------------------------
  if (phase === 'error') {
    return (
      <section className="mpanel" aria-label="Lobby">
        {head}
        <p className="lobby-error" role="alert">
          {error ?? 'Something went wrong.'}
        </p>
        <div className="mpanel-actions">
          <button
            type="button"
            className="btn btn-gold"
            onClick={() => {
              click();
              resetPanel();
            }}
          >
            Try again
          </button>
        </div>
      </section>
    );
  }

  // ---- Idle: create or join ----------------------------------------------
  const canJoin = joinCode.replace(/[\s\-_.]/g, '').length >= 6;
  const previewName = name.trim() || 'Commander';

  return (
    <section className="mpanel" aria-label="Lobby">
      {head}
      <p className="mpanel-lead">
        Play against a friend on another device. The host creates a lobby and shares the 6-character code; the guest enters it. Host commands White, guest
        commands Black.
      </p>

      <label className="lobby-field">
        <span className="mpanel-label">Your name</span>
        <input
          type="text"
          className="lobby-input"
          value={name}
          maxLength={16}
          placeholder="Commander"
          autoComplete="off"
          spellCheck={false}
          onChange={(e) => setName(e.target.value)}
        />
      </label>

      <div className="lobby-split">
        <div className="lobby-card">
          <span className="lobby-card-icon">
            <CrownIcon size={20} />
          </span>
          <strong>Create a lobby</strong>
          <span>You command White. A code and invite link are generated for your opponent.</span>
          <button type="button" className="btn btn-gold" onClick={startHost}>
            Create lobby
          </button>
        </div>

        <div className="lobby-card">
          <span className="lobby-card-icon">
            <ShieldIcon size={20} />
          </span>
          <strong>Join with a code</strong>
          <span>Enter the code the host gave you. You command Black.</span>
          <form
            className="lobby-join"
            onSubmit={(e) => {
              e.preventDefault();
              startJoin();
            }}
          >
            <input
              type="text"
              className="lobby-input lobby-code-input"
              aria-label="Lobby code"
              value={joinCode}
              maxLength={8}
              placeholder="CODE"
              autoCapitalize="characters"
              autoComplete="off"
              autoCorrect="off"
              spellCheck={false}
              onChange={(e) => onCodeInput(e.target.value)}
            />
            <button type="submit" className="btn btn-gold" disabled={!canJoin}>
              Join lobby
            </button>
          </form>
        </div>
      </div>

      <p className="mpanel-note">
        Both players see the same battle. You will play as <strong>{previewName}</strong>.
      </p>
    </section>
  );
}

// ---------------------------------------------------------------------------
// Host / switch
// ---------------------------------------------------------------------------

export function MenuPanelHost() {
  const panel = useUiStore((s) => s.panel);
  if (!panel) return null;
  return panel === 'solo' ? <SoloPanel /> : <LobbyPanel />;
}

/** Reads `?lobby=CODE` from the page URL (invite links). */
export function readInviteCode(): string | null {
  try {
    const code = new URLSearchParams(window.location.search).get('lobby');
    if (!code) return null;
    return code.toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 6);
  } catch {
    return null;
  }
}

export function saveResumeFlag(code: string): void {
  try {
    sessionStorage.setItem(RESUME_KEY, code);
  } catch {
    // ignore
  }
}

export function takeResumeFlag(): string | null {
  try {
    const value = sessionStorage.getItem(RESUME_KEY);
    if (value) sessionStorage.removeItem(RESUME_KEY);
    return value;
  } catch {
    return null;
  }
}

export type { MenuPanel };
