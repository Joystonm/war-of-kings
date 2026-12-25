import { audio } from '../audio/audio.ts';
import { BOT_LEVELS } from '../engine/chessBot.ts';
import { useGameStore } from '../game/gameState.ts';
import { useLobbyStore } from '../net/lobby.ts';
import { CrownIcon, MenuIcon, RestartIcon, ShieldIcon, UndoIcon } from './icons.tsx';
import { victoryPresentation } from './victoryText.ts';

function formatDuration(ms: number): string {
  const total = Math.max(0, Math.floor(ms / 1000));
  const m = Math.floor(total / 60);
  const s = total % 60;
  return `${m}:${String(s).padStart(2, '0')}`;
}

export function VictoryOverlay({ startedAt }: { startedAt: number }) {
  const showVictory = useGameStore((s) => s.showVictory);
  const phase = useGameStore((s) => s.phase);
  const status = useGameStore((s) => s.status);
  const history = useGameStore((s) => s.history);
  const captured = useGameStore((s) => s.captured);
  const pendingPromotion = useGameStore((s) => s.pendingPromotion);
  const mode = useGameStore((s) => s.mode);
  const playerColor = useGameStore((s) => s.playerColor);
  const onlineColor = useGameStore((s) => s.onlineColor);
  const botLevel = useGameStore((s) => s.botLevel);
  const rematchRequested = useGameStore((s) => s.rematchRequested);
  const restart = useGameStore((s) => s.restart);
  const undo = useGameStore((s) => s.undo);
  const returnToMenu = useGameStore((s) => s.returnToMenu);
  const peerWantsRematch = useLobbyStore((s) => s.peerWantsRematch);
  const iWantRematch = useLobbyStore((s) => s.iWantRematch);
  const peerName = useLobbyStore((s) => s.peerName);
  const peerOnline = useLobbyStore((s) => s.peerOnline);
  const lobbyCode = useLobbyStore((s) => s.code);

  if (!showVictory || phase !== 'gameover' || pendingPromotion) return null;

  const view = victoryPresentation({ mode, status, playerColor, onlineColor, botLevel, peerName });
  const lost = captured.byWhite.length + captured.byBlack.length;
  const remaining = 32 - lost;
  const duration = formatDuration(Date.now() - startedAt);
  const isMate = status.isCheckmate && Boolean(status.winner);

  // Online rematch button state.
  let rematchLabel = 'Request Rematch';
  let rematchDisabled = false;
  if (mode === 'online') {
    if (peerWantsRematch && !iWantRematch) rematchLabel = 'Accept Rematch';
    else if (iWantRematch && !peerWantsRematch) {
      rematchLabel = peerOnline ? 'Waiting for opponent…' : 'Waiting for opponent to return…';
      rematchDisabled = true;
    } else if (iWantRematch && peerWantsRematch) {
      rematchLabel = 'Starting rematch…';
      rematchDisabled = true;
    }
  }
  const primaryDisabled = mode === 'online' ? rematchDisabled || (rematchRequested && !iWantRematch) : false;

  const click = () => {
    void audio.unlock();
    audio.play('click', { volume: 0.7 });
  };

  return (
    <div className="victory" role="dialog" aria-modal="true" aria-labelledby="victory-title">
      <div className="victory-card" data-side={view.side} data-mode={mode}>
        <div className="victory-crest">{isMate ? <CrownIcon size={30} /> : <ShieldIcon size={30} />}</div>
        <span className="victory-eyebrow">{view.eyebrow}</span>
        <h2 className="victory-title" id="victory-title">
          {view.title}
        </h2>
        <p className="victory-sub">{view.subtitle}</p>

        {mode === 'online' && peerWantsRematch && !iWantRematch ? <p className="victory-rematch-note">Your opponent wants a rematch.</p> : null}
        {mode === 'online' && iWantRematch && !peerWantsRematch ? (
          <p className="victory-rematch-note">
            {peerOnline ? 'Waiting for your opponent to accept…' : 'Opponent is offline — waiting for them to return…'}
          </p>
        ) : null}

        <div className="victory-stats">
          <div className="victory-stat">
            <strong>{history.length}</strong>
            <span>Moves played</span>
          </div>
          <div className="victory-stat">
            <strong>{remaining}</strong>
            <span>Warriors standing</span>
          </div>
          <div className="victory-stat">
            <strong>{duration}</strong>
            <span>Battle time</span>
          </div>
        </div>

        <div className="victory-actions">
          <button
            type="button"
            className="btn btn-gold"
            data-action={mode === 'online' ? 'rematch' : 'again'}
            disabled={primaryDisabled}
            onClick={() => {
              click();
              if (mode === 'online') useGameStore.getState().requestRematch();
              else restart();
            }}
          >
            <RestartIcon size={16} />
            {mode === 'online' ? rematchLabel : 'Play Again'}
          </button>
          {mode === 'online' ? null : (
            <button
              type="button"
              className="btn btn-ghost"
              data-action="undo"
              disabled={history.length === 0}
              onClick={() => {
                click();
                undo();
              }}
            >
              <UndoIcon size={16} />
              Undo Last Move
            </button>
          )}
          <button
            type="button"
            className="btn btn-ghost"
            data-action="menu"
            onClick={() => {
              click();
              returnToMenu();
            }}
          >
            <MenuIcon size={16} />
            Main Menu
          </button>
        </div>

        {mode === 'solo' ? (
          <p className="victory-footnote">
            {BOT_LEVELS[botLevel ?? 'medium'].label} difficulty · Undo rewinds your move and the bot&apos;s reply. Press R for a new battle.
          </p>
        ) : null}
        {mode === 'online' ? <p className="victory-footnote">Lobby {lobbyCode ?? ''} · A rematch starts when both sides agree.</p> : null}
      </div>
    </div>
  );
}
