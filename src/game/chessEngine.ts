import { Chess } from 'chess.js';
import type {
  CapturedSummary,
  GameOverReason,
  GameStatus,
  MoveInfo,
  PieceColor,
  PieceOnBoard,
  PieceType,
  PromotionPiece,
  SquareName,
} from './types.ts';
import { isSquareName } from '../utils/boardCoordinates.ts';

/** Structural view of a verbose chess.js move (keeps this module easy to test). */
export interface EngineMove {
  from: string;
  to: string;
  color: PieceColor;
  piece: PieceType;
  captured?: PieceType;
  promotion?: PromotionPiece;
  flags: string;
  san: string;
  before: string;
  after: string;
}

export interface EngineMoveRequest {
  from: SquareName;
  to: SquareName;
  promotion?: PromotionPiece;
}

export function createChess(fen?: string): Chess {
  return fen ? new Chess(fen) : new Chess();
}

export function oppositeColor(color: PieceColor): PieceColor {
  return color === 'w' ? 'b' : 'w';
}

export function getLegalMoves(chess: Chess, square: SquareName): EngineMove[] {
  if (!isSquareName(square)) return [];
  try {
    return chess.moves({ square: square as never, verbose: true }) as unknown as EngineMove[];
  } catch {
    return [];
  }
}

export function getLegalTargets(chess: Chess, square: SquareName): SquareName[] {
  const seen = new Set<string>();
  for (const move of getLegalMoves(chess, square)) seen.add(move.to);
  return [...seen];
}

export function needsPromotion(chess: Chess, from: SquareName, to: SquareName): boolean {
  return getLegalMoves(chess, from).some((m) => m.to === to && Boolean(m.promotion));
}

export function findLegalMove(
  chess: Chess,
  from: SquareName,
  to: SquareName,
  promotion?: PromotionPiece,
): EngineMove | null {
  const candidates = getLegalMoves(chess, from).filter((m) => m.to === to);
  if (candidates.length === 0) return null;
  if (promotion) {
    return candidates.find((m) => m.promotion === promotion) ?? null;
  }
  return candidates.find((m) => !m.promotion) ?? null;
}

/**
 * Apply a move through chess.js. Returns null when the move is illegal.
 * chess.js is the single source of truth for all movement rules.
 */
export function applyMove(chess: Chess, request: EngineMoveRequest): EngineMove | null {
  const legal = findLegalMove(chess, request.from, request.to, request.promotion);
  if (!legal) return null;
  try {
    const made = chess.move({ from: request.from, to: request.to, promotion: request.promotion });
    if (!made) return null;
    return made as unknown as EngineMove;
  } catch {
    return null;
  }
}

export function toMoveInfo(move: EngineMove): MoveInfo {
  const flags = move.flags || '';
  const isCastle = flags.includes('k') || flags.includes('q');
  const isEnPassant = flags.includes('e');
  const isCapture = Boolean(move.captured) || flags.includes('c') || isEnPassant;
  const isPromotion = Boolean(move.promotion) || flags.includes('p');

  let rookFrom: string | undefined;
  let rookTo: string | undefined;
  if (flags.includes('k')) {
    rookFrom = move.color === 'w' ? 'h1' : 'h8';
    rookTo = move.color === 'w' ? 'f1' : 'f8';
  } else if (flags.includes('q')) {
    rookFrom = move.color === 'w' ? 'a1' : 'a8';
    rookTo = move.color === 'w' ? 'd1' : 'd8';
  }

  let capturedSquare: string | undefined;
  if (isEnPassant) {
    // The captured pawn sits beside the destination, not on it.
    capturedSquare = `${move.to[0]}${move.color === 'w' ? '5' : '4'}`;
  } else if (move.captured) {
    capturedSquare = move.to;
  }

  const san = move.san || '';
  return {
    from: move.from,
    to: move.to,
    color: move.color,
    piece: move.piece,
    captured: move.captured,
    capturedSquare,
    promotion: move.promotion,
    flags,
    san,
    before: move.before,
    after: move.after,
    rookFrom,
    rookTo,
    isCapture,
    isEnPassant,
    isCastle,
    isPromotion,
    givesCheck: san.includes('+') || san.includes('#'),
    givesCheckmate: san.includes('#'),
  };
}

export function getPieces(chess: Chess): PieceOnBoard[] {
  const result: PieceOnBoard[] = [];
  const board = chess.board();
  for (const row of board) {
    for (const cell of row) {
      if (cell) result.push({ square: cell.square, type: cell.type as PieceType, color: cell.color as PieceColor });
    }
  }
  return result;
}

export function getKingSquare(chess: Chess, color: PieceColor): SquareName | null {
  for (const piece of getPieces(chess)) {
    if (piece.type === 'k' && piece.color === color) return piece.square;
  }
  return null;
}

export function getStatus(chess: Chess): GameStatus {
  const turn = chess.turn() as PieceColor;
  const inCheck = chess.inCheck();
  const isCheckmate = chess.isCheckmate();
  const isStalemate = chess.isStalemate();
  const isInsufficient = chess.isInsufficientMaterial();
  const isThreefold = chess.isThreefoldRepetition();
  const isFifty = chess.isDrawByFiftyMoves();
  const isDraw = chess.isDraw() || isInsufficient || isThreefold || isFifty;
  const isGameOver = isCheckmate || isStalemate || isDraw;

  let drawReason: GameOverReason | null = null;
  if (!isCheckmate && !isStalemate && isDraw) {
    if (isInsufficient) drawReason = 'insufficient-material';
    else if (isThreefold) drawReason = 'threefold-repetition';
    else if (isFifty) drawReason = 'fifty-move-rule';
    else drawReason = 'draw';
  }

  const reason: GameOverReason | null = isCheckmate ? 'checkmate' : isStalemate ? 'stalemate' : drawReason;
  const winner: PieceColor | null = isCheckmate ? oppositeColor(turn) : null;

  return {
    turn,
    inCheck,
    checkSquare: inCheck ? getKingSquare(chess, turn) : null,
    isCheckmate,
    isStalemate,
    isDraw,
    isGameOver,
    drawReason,
    reason,
    winner,
    kingSquare: {
      w: getKingSquare(chess, 'w'),
      b: getKingSquare(chess, 'b'),
    },
  };
}

export function getHistory(chess: Chess): MoveInfo[] {
  const history = chess.history({ verbose: true }) as unknown as EngineMove[];
  return history.map(toMoveInfo);
}

export function getLastMove(chess: Chess): MoveInfo | null {
  const history = getHistory(chess);
  return history.length ? history[history.length - 1] : null;
}

/** Captured pieces are derived from move history, so promotions never look like captures. */
export function getCaptured(chess: Chess): CapturedSummary {
  const summary: CapturedSummary = { byWhite: [], byBlack: [] };
  const history = chess.history({ verbose: true }) as unknown as EngineMove[];
  for (const move of history) {
    if (!move.captured) continue;
    if (move.color === 'w') summary.byWhite.push(move.captured);
    else summary.byBlack.push(move.captured);
  }
  return summary;
}

const CAPTURE_ORDER: PieceType[] = ['q', 'r', 'b', 'n', 'p'];

export function sortCaptured(pieces: PieceType[]): PieceType[] {
  return [...pieces].sort((a, b) => CAPTURE_ORDER.indexOf(a) - CAPTURE_ORDER.indexOf(b));
}

export function materialScore(captured: CapturedSummary): { white: number; black: number; advantage: number } {
  const value: Record<PieceType, number> = { p: 1, n: 3, b: 3, r: 5, q: 9, k: 0 };
  const white = captured.byWhite.reduce((sum, p) => sum + value[p], 0);
  const black = captured.byBlack.reduce((sum, p) => sum + value[p], 0);
  return { white, black, advantage: white - black };
}

export function getFen(chess: Chess): string {
  return chess.fen();
}

export function getTurn(chess: Chess): PieceColor {
  return chess.turn() as PieceColor;
}

export function undoMove(chess: Chess): MoveInfo | null {
  const undone = chess.undo() as unknown as EngineMove | null;
  return undone ? toMoveInfo(undone) : null;
}

export function isPromotionPiece(value: string): value is PromotionPiece {
  return value === 'q' || value === 'r' || value === 'b' || value === 'n';
}
