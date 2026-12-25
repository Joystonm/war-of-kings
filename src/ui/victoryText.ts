// Pure text selection for the victory overlay, shared by the component and the unit tests.
// Local play keeps the classic "WHITE REIGNS" headlines; Solo and Lobby report the result from
// the local player's point of view (VICTORY / DEFEAT).
import { BOT_LEVELS } from '../engine/chessBot.ts';
import { victoryHeadline } from '../game/gameState.ts';
import type { BotLevel, GameMode, GameStatus, PieceColor } from '../game/types.ts';

export interface VictoryInput {
  mode: GameMode;
  status: GameStatus;
  /** Solo: colour of the human. */
  playerColor: PieceColor;
  /** Online: colour of the local player. */
  onlineColor: PieceColor | null;
  /** Solo: difficulty. */
  botLevel: BotLevel | null;
  /** Online: opponent's display name. */
  peerName: string | null;
}

export interface VictoryText {
  title: string;
  subtitle: string;
  /** Drives the card's colour: 'w' gold, 'b' crimson, 'draw' neutral. */
  side: 'w' | 'b' | 'draw';
  eyebrow: string;
}

function capFirst(text: string): string {
  return text ? text.charAt(0).toUpperCase() + text.slice(1) : text;
}

export function victoryPresentation(input: VictoryInput): VictoryText {
  const base = victoryHeadline(input.status);
  const isMate = input.status.isCheckmate && Boolean(input.status.winner);
  let title = base.title;
  let subtitle = base.subtitle;
  let side: 'w' | 'b' | 'draw' = input.status.winner ?? 'draw';
  const decided = isMate ? 'The battle is decided' : 'The field is held in balance';
  let eyebrow = decided;

  if (input.mode === 'solo') {
    const label = BOT_LEVELS[input.botLevel ?? 'medium'].label;
    eyebrow = `${decided} · Solo vs ${label}`;
    if (isMate && input.status.winner) {
      const won = input.status.winner === input.playerColor;
      title = won ? 'VICTORY' : 'DEFEAT';
      subtitle = won ? `The ${label} bot has been crushed — the crown is yours` : `The ${label} bot has claimed the crown`;
      side = won ? 'w' : 'b';
    }
  } else if (input.mode === 'online') {
    const name = input.peerName ?? null;
    eyebrow = `${decided} · Lobby${name ? ` vs ${name}` : ''}`;
    if (isMate && input.status.winner) {
      const won = input.status.winner === input.onlineColor;
      title = won ? 'VICTORY' : 'DEFEAT';
      subtitle = won ? `You have defeated ${name ?? 'your rival'}` : `${capFirst(name ?? 'Your rival')} has claimed the crown`;
      side = won ? 'w' : 'b';
    }
  }

  return { title, subtitle, side, eyebrow };
}
