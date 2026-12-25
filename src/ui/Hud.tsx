import { useEffect, useMemo, useRef } from 'react';
import { audio } from '../audio/audio.ts';
import { BOT_LEVELS } from '../engine/chessBot.ts';
import { materialScore, sortCaptured } from '../game/chessEngine.ts';
import { displayTurn, isInputLocked, useGameStore } from '../game/gameState.ts';
import type { CameraPreset, MoveInfo, PieceType } from '../game/types.ts';
import { PIECE_GLYPHS } from '../game/types.ts';
import { useLobbyStore } from '../net/lobby.ts';
import { cameraViewLabel } from '../scene/CameraRig.tsx';
import {
  CameraIcon,
  ChevronIcon,
  CrownIcon,
  HistoryIcon,
  MenuIcon,
  RestartIcon,
  SettingsIcon,
  SoundOffIcon,
  SoundOnIcon,
  UndoIcon,
} from './icons.tsx';
import { useUiStore } from './uiState.ts';

function CapturedRow({ pieces, owner }: { pieces: PieceType[]; owner: 'w' | 'b' }) {
  const sorted = sortCaptured(pieces);
  return (
    <div className="hud-glyphs" aria-label={`${sorted.length} captured`}>
      {sorted.length === 0 ? (
        <span className="empty">no losses yet</span>
      ) : (
        sorted.map((type, i) => (
          <span key={`${type}-${i}`} className={`glyph ${owner}`} title={type.toUpperCase()}>
            {PIECE_GLYPHS[type][owner]}
          </span>
        ))
      )}
    </div>
  );
}

interface MovePair {
  num: number;
  white?: MoveInfo;
  black?: MoveInfo;
}

function useMovePairs(history: MoveInfo[]): MovePair[] {
  return useMemo(() => {
    const pairs: MovePair[] = [];
    let i = 0;
    while (i < history.length) {
      const first = history[i];
      if (first.color === 'w') {
        const second = history[i + 1];
        if (second && second.color === 'b') {
          pairs.push({ num: pairs.length + 1, white: first, black: second });
          i += 2;
        } else {
          pairs.push({ num: pairs.length + 1, white: first });
          i += 1;
        }
      } else {
        pairs.push({ num: pairs.length + 1, black: first });
        i += 1;
      }
    }
    return pairs;
  }, [history]);
}

function MoveHistory() {
  const history = useGameStore((s) => s.history);
  const pairs = useMovePairs(history);
  const open = useUiStore((s) => s.historyOpen);
  const toggle = useUiStore((s) => s.toggleHistory);
  const listRef = useRef<HTMLOListElement>(null);

  useEffect(() => {
    const el = listRef.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, [history.length]);

  const lastIndex = history.length - 1;

  return (
    <aside className="hud-history" data-open={open} aria-label="Move history">
      <button type="button" className="hud-history-head" onClick={toggle} aria-expanded={open}>
        <HistoryIcon size={15} />
        <span>Chronicle</span>
        <ChevronIcon size={15} />
      </button>
      {open ? (
        pairs.length === 0 ? (
          <p className="hud-moves-empty">The banners are raised. White moves first.</p>
        ) : (
          <ol className="hud-moves" ref={listRef}>
            {pairs.map((pair) => {
              const wIdx = (pair.num - 1) * 2;
              const bIdx = wIdx + 1;
              return (
                <li key={pair.num} className={pair.black ? (bIdx === lastIndex ? 'latest' : '') : wIdx === lastIndex ? 'latest' : ''}>
                  <span className="num">{pair.num}.</span>
                  <span className="san w">{pair.white?.san ?? ''}</span>
                  <span className="san b">{pair.black?.san ?? ''}</span>
                </li>
              );
            })}
          </ol>
        )
      ) : null}
    </aside>
  );
}

const PRESETS: { id: CameraPreset; label: string; title: string }[] = [
  { id: 'default', label: 'Default', title: 'Classic three-quarter board view (1)' },
  { id: 'tactical', label: 'Tactical', title: 'High overview of the whole field (2)' },
  { id: 'dramatic', label: 'Dramatic', title: 'Low cinematic angle (3)' },
];

export function Hud() {
  const status = useGameStore((s) => s.status);
  const captured = useGameStore((s) => s.captured);
  const history = useGameStore((s) => s.history);
  const activeSequence = useGameStore((s) => s.activeSequence);
  const settings = useGameStore((s) => s.settings);
  const cameraView = useGameStore((s) => s.cameraView);
  const cameraPreset = useGameStore((s) => s.cameraPreset);
  const showVictory = useGameStore((s) => s.showVictory);
  const phase = useGameStore((s) => s.phase);
  const pendingPromotion = useGameStore((s) => s.pendingPromotion);
  const mode = useGameStore((s) => s.mode);
  const botLevel = useGameStore((s) => s.botLevel);
  const playerColor = useGameStore((s) => s.playerColor);
  const onlineColor = useGameStore((s) => s.onlineColor);
  const botThinking = useGameStore((s) => s.botThinking);
  const lobbyCode = useLobbyStore((s) => s.code);
  const peerName = useLobbyStore((s) => s.peerName);
  const peerOnline = useLobbyStore((s) => s.peerOnline);
  const connectionNote = useLobbyStore((s) => s.connectionNote);

  const undo = useGameStore((s) => s.undo);
  const restart = useGameStore((s) => s.restart);
  const returnToMenu = useGameStore((s) => s.returnToMenu);
  const setSetting = useGameStore((s) => s.setSetting);
  const setCameraPreset = useGameStore((s) => s.setCameraPreset);
  const openModal = useUiStore((s) => s.openModal);

  const turn = displayTurn({ activeSequence, status });
  const score = materialScore(captured);
  const locked = isInputLocked({ phase, activeSequence, pendingPromotion, showVictory });
  const canUndo = history.length > 0 && !activeSequence && !pendingPromotion && mode !== 'online';
  const canRestart = mode !== 'online';
  const inCheck = status.inCheck && !showVictory;
  const botLabel = botLevel ? BOT_LEVELS[botLevel].label : 'Bot';
  const myColor = mode === 'solo' ? playerColor : mode === 'online' ? onlineColor : null;

  const sideLabel = turn === 'w' ? "White's Move" : "Black's Move";
  const moveNumber = Math.floor(history.length / 2) + 1;
  const subLabel = activeSequence
    ? activeSequence.kind === 'checkmate'
      ? 'The king has fallen'
      : activeSequence.kind === 'capture'
        ? 'Battle in progress'
        : 'Advancing'
    : status.isGameOver
      ? 'The battle is decided'
      : mode === 'solo' && botThinking
        ? `${botLabel} bot is plotting…`
        : inCheck
          ? 'The king is in check'
          : `Move ${moveNumber}`;

  const advantageSide = score.advantage > 0 ? 'w' : score.advantage < 0 ? 'b' : null;
  const advantageValue = Math.abs(score.advantage);

  const click = () => {
    void audio.unlock();
    audio.play('click', { volume: 0.6 });
  };

  return (
    <div className="hud">
      <header className="hud-top">
        <div className="hud-captures hud-captures-w" aria-label="Pieces captured by White">
          <span className="hud-label">White has captured</span>
          <CapturedRow pieces={captured.byWhite} owner="b" />
        </div>

        <div className="hud-turn" data-turn={turn} data-check={inCheck} role="status" aria-live="polite">
          <div className="hud-turn-crest">
            <CrownIcon size={20} />
          </div>
          <div className="hud-turn-text">
            <span className="hud-turn-side">{sideLabel}</span>
            <span className="hud-turn-sub">{subLabel}</span>
          </div>
          {advantageSide && advantageValue > 0 ? (
            <span className="hud-advantage" title="Material advantage">
              {advantageSide === 'w' ? 'White' : 'Black'} +{advantageValue}
            </span>
          ) : null}
        </div>

        <div className="hud-captures hud-captures-b" aria-label="Pieces captured by Black">
          <span className="hud-label">Black has captured</span>
          <CapturedRow pieces={captured.byBlack} owner="w" />
        </div>
      </header>

      {mode === 'solo' ? (
        <div className="hud-mode" data-mode="solo" data-thinking={botThinking} role="status" aria-live="polite">
          <span className="hud-mode-tag">Solo</span>
          <span>vs {botLabel} bot</span>
          <span className="hud-mode-sep" aria-hidden="true" />
          <span>
            You are <strong>{myColor === 'b' ? 'Black' : 'White'}</strong>
          </span>
          {botThinking ? (
            <span className="hud-mode-thinking">
              <i className="spinner spinner-sm" aria-hidden="true" />
              thinking…
            </span>
          ) : null}
        </div>
      ) : null}

      {mode === 'online' ? (
        <div className="hud-mode" data-mode="online" data-online={peerOnline} role="status" aria-live="polite">
          <span className="hud-mode-tag">Lobby</span>
          {lobbyCode ? <span className="hud-mode-code">{lobbyCode}</span> : null}
          <span>
            You are <strong>{myColor === 'b' ? 'Black' : 'White'}</strong>
          </span>
          {peerName ? (
            <>
              <span className="hud-mode-sep" aria-hidden="true" />
              <span>vs {peerName}</span>
            </>
          ) : null}
          <span className="hud-mode-sep" aria-hidden="true" />
          <span className="hud-mode-conn" data-online={peerOnline} title="Opponent connection">
            <i aria-hidden="true" />
            {peerOnline ? 'opponent online' : connectionNote || 'opponent reconnecting…'}
          </span>
        </div>
      ) : null}

      <MoveHistory />

      <footer className="hud-bottom">
        <div className="hud-actions">
          <button
            type="button"
            className="btn btn-ghost btn-sm"
            onClick={() => {
              click();
              undo();
            }}
            disabled={!canUndo}
            title={mode === 'online' ? 'Undo is not available in online battles' : 'Undo the last move (U)'}
          >
            <UndoIcon size={15} />
            <span>Undo</span>
          </button>
          <button
            type="button"
            className="btn btn-ghost btn-sm"
            onClick={() => {
              click();
              restart();
            }}
            disabled={!canRestart}
            title={canRestart ? 'Restart the battle (R)' : 'Rematch is offered at the end of the battle'}
          >
            <RestartIcon size={15} />
            <span>Restart</span>
          </button>
          <button
            type="button"
            className="btn btn-ghost btn-sm"
            onClick={() => {
              click();
              returnToMenu();
            }}
            title="Return to the main menu"
          >
            <MenuIcon size={15} />
            <span>Menu</span>
          </button>
        </div>

        <div className="hud-camera" aria-label="Camera controls">
          <span className="hud-camera-label">
            <CameraIcon size={14} />
            {cameraViewLabel(cameraView, phase)}
          </span>
          <div className="segmented" role="group" aria-label="Camera presets">
            {PRESETS.map((p) => (
              <button
                key={p.id}
                type="button"
                aria-pressed={cameraView === 'board' && cameraPreset === p.id}
                disabled={Boolean(activeSequence)}
                title={p.title}
                onClick={() => {
                  click();
                  setCameraPreset(p.id);
                }}
              >
                {p.label}
              </button>
            ))}
          </div>
        </div>

        <div className="hud-quick">
          <button
            type="button"
            className="icon-btn"
            aria-label={settings.sound ? 'Mute sound' : 'Unmute sound'}
            title={settings.sound ? 'Sound on (M)' : 'Sound muted (M)'}
            onClick={() => {
              void audio.unlock();
              const next = !settings.sound;
              setSetting('sound', next);
              if (next) audio.play('click', { volume: 0.6 });
            }}
          >
            {settings.sound ? <SoundOnIcon size={18} /> : <SoundOffIcon size={18} />}
          </button>
          <button
            type="button"
            className="icon-btn"
            aria-label="Open settings"
            title="Settings"
            onClick={() => {
              click();
              openModal('settings');
            }}
          >
            <SettingsIcon size={18} />
          </button>
        </div>
      </footer>
      <span hidden>{locked ? 'locked' : 'ready'}</span>
    </div>
  );
}
