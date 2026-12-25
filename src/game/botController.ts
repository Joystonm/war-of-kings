// Drives the Solo-mode bot: watches the store and, whenever it is the bot's turn and the board is
// idle (no cinematic running), asks the engine worker for a move and plays it through the same
// `attemptMove` path a human uses — so the move is validated by chess.js and animated identically.
import { BotClient } from '../engine/botClient.ts';
import { BOT_LEVELS } from '../engine/chessBot.ts';
import type { PromotionPiece, SquareName } from './types.ts';
import { useGameStore, type GameStore } from './gameState.ts';

let client: BotClient | null = null;
let pendingTimer: ReturnType<typeof setTimeout> | null = null;
let requestSeq = 0;
let installed = false;
/** True while the bot's move is being committed, so the store subscription does not re-schedule. */
let applying = false;

function isBotTurn(state: GameStore): boolean {
  return (
    state.mode === 'solo' &&
    state.phase === 'playing' &&
    !state.showVictory &&
    Boolean(state.botLevel) &&
    state.status.turn !== state.playerColor &&
    !state.status.isGameOver
  );
}

function cancelPending(): void {
  requestSeq += 1;
  if (pendingTimer) {
    clearTimeout(pendingTimer);
    pendingTimer = null;
  }
}

function evaluate(state: GameStore): void {
  if (applying) return;
  if (!isBotTurn(state)) {
    if (pendingTimer || state.botThinking) cancelPending();
    if (state.botThinking) useGameStore.setState({ botThinking: false });
    return;
  }
  // Wait for the player's cinematic (or promotion choice) to finish before thinking.
  if (state.activeSequence || state.pendingPromotion) return;
  if (pendingTimer || state.botThinking) return;
  schedule(state);
}

function schedule(state: GameStore): void {
  const level = state.botLevel;
  if (!level) return;
  const spec = BOT_LEVELS[level];
  const fen = state.chess.fen();
  const ticket = (requestSeq += 1);
  useGameStore.setState({ botThinking: true });
  const startedAt = Date.now();

  pendingTimer = setTimeout(() => {
    pendingTimer = null;
    void (async () => {
      if (!client) client = new BotClient();
      let move: Awaited<ReturnType<BotClient['think']>> = null;
      try {
        move = await client.think(fen, { level });
      } catch {
        move = null;
      }
      if (ticket !== requestSeq) return; // cancelled (undo / restart / menu)

      const current = useGameStore.getState();
      if (current.mode !== 'solo' || current.botLevel !== level || current.chess.fen() !== fen || current.activeSequence || current.pendingPromotion) {
        if (ticket === requestSeq) useGameStore.setState({ botThinking: false });
        return;
      }

      // A short pause so the reply feels considered rather than instant.
      const wait = Math.max(0, spec.thinkMs - (Date.now() - startedAt));
      if (wait > 0) await new Promise<void>((resolve) => setTimeout(resolve, wait));
      if (ticket !== requestSeq) return;

      const latest = useGameStore.getState();
      if (latest.mode !== 'solo' || latest.chess.fen() !== fen || latest.activeSequence || latest.pendingPromotion) {
        if (ticket === requestSeq) useGameStore.setState({ botThinking: false });
        return;
      }
      applying = true;
      try {
        useGameStore.setState({ botThinking: false });
        if (!move) return;
        const result = latest.applyBotMove(move.from as SquareName, move.to as SquareName, move.promotion as PromotionPiece | undefined);
        if (result !== 'moved') useGameStore.setState({ botThinking: false });
      } finally {
        applying = false;
      }
    })();
  }, 50);
}

/** Starts watching the store for bot turns. Returns a cleanup function. */
export function installBotController(): () => void {
  if (installed) return () => undefined;
  installed = true;
  const unsubscribe = useGameStore.subscribe((state) => evaluate(state));
  evaluate(useGameStore.getState());
  return () => {
    installed = false;
    unsubscribe();
    cancelPending();
    client?.dispose();
    client = null;
    useGameStore.setState({ botThinking: false });
  };
}

/** True when the bot's worker is doing the search (exposed for debugging / tests). */
export function botUsesWorker(): boolean {
  return Boolean(client?.usesWorker);
}
