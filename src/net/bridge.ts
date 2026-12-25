// Thin, dependency-free bridge between the game store and the online lobby client.
// The store calls these hooks; the lobby client registers them. Keeping the bridge in its own
// module avoids a circular import between the store and the networking code.
import type { MoveInfo, PieceColor, PromotionPiece, SquareName } from '../game/types.ts';

export interface RemoteMove {
  from: SquareName;
  to: SquareName;
  promotion?: PromotionPiece;
  san?: string;
}

export interface NetBridge {
  /** A move made locally in online mode (already applied to chess.js) — publish it to the peer. */
  onLocalMove?: (move: MoveInfo) => void;
  /** The local player asked for a rematch. */
  onRematchRequest?: () => void;
  /** The local player left the game (menu / disconnect). */
  onLeave?: () => void;
  /** A remote move could not be applied — ask the host for a fresh position. */
  onDesync?: () => void;
  /** The host's position changed (start / rematch / resync). */
  onHostState?: (state: { history: string[]; white: PieceColor; black: PieceColor }) => void;
}

export const netBridge: NetBridge = {};
