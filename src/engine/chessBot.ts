// Chess bot for Solo mode: negamax + alpha-beta with quiescence search, built on chess.js.
//
// chess.js stays the single rules authority: the bot only reads legal moves from a chess.js
// instance and plays the chosen move back through the normal `attemptMove` path. The search uses
// chess.js's internal move generator (`_moves` / `_makeMove` / `_undoMove`) when it is available
// (≈ 10× faster than `moves({ verbose: true })`), and falls back to the public API otherwise.
//
// Levels:
//   low    – depth 1, no quiescence, wide noise + occasional random move (a beginner)
//   medium – depth 2 + quiescence, small noise among near-equal moves
//   expert – iterative deepening to depth 5 + quiescence inside a time budget
import { Chess } from 'chess.js';
import type { BotLevel, PromotionPiece } from '../game/types.ts';

export type { BotLevel };

export interface RawMove {
  color: 'w' | 'b';
  from: number;
  to: number;
  piece: string;
  captured?: string;
  promotion?: string;
  flags: number;
}

export interface BotMove {
  from: string;
  to: string;
  promotion?: PromotionPiece;
  san: string;
  /** Evaluation in centipawns from the bot's (side to move) point of view. */
  score: number;
  /** Deepest fully searched depth (0 for an immediate random pick). */
  depth: number;
  nodes: number;
  timeMs: number;
}

export interface BotOptions {
  level: BotLevel;
  /** Override the level's thinking-time budget in milliseconds. */
  timeMs?: number;
  /** Seed for the PRNG (tests pass a fixed seed). */
  seed?: number;
  /** Clock override for deterministic tests. */
  now?: () => number;
}

export interface BotLevelSpec {
  id: BotLevel;
  /** Display name shown in the Solo panel. */
  label: string;
  /** One-line description shown in the Solo panel. */
  blurb: string;
  /** Short "thinking" delay added by the controller so the bot does not answer instantly. */
  thinkMs: number;
  maxDepth: number;
  quiescence: boolean;
  timeMs: number;
  /** Probability of playing a uniformly random legal move. */
  blunder: number;
  /** Root moves within this many centipawns of the best are considered equally good. */
  noise: number;
}

export const BOT_LEVELS: Record<BotLevel, BotLevelSpec> = {
  low: {
    id: 'low',
    label: 'Low',
    blurb: 'Squire — sees one move ahead and often misses threats. A gentle first opponent.',
    thinkMs: 350,
    maxDepth: 1,
    quiescence: false,
    timeMs: 150,
    blunder: 0.3,
    noise: 90,
  },
  medium: {
    id: 'medium',
    label: 'Medium',
    blurb: 'Knight — calculates two moves ahead, punishes hanging pieces and simple tactics.',
    thinkMs: 550,
    maxDepth: 2,
    quiescence: true,
    timeMs: 600,
    blunder: 0,
    noise: 25,
  },
  expert: {
    id: 'expert',
    label: 'Expert',
    blurb: 'Warlord — deep alpha-beta search with quiescence; ruthless about material and mates.',
    thinkMs: 700,
    maxDepth: 5,
    quiescence: true,
    timeMs: 1600,
    blunder: 0,
    noise: 0,
  },
};

export const BOT_LEVEL_ORDER: BotLevel[] = ['low', 'medium', 'expert'];

// ---------------------------------------------------------------------------
// chess.js internals (feature-detected)
// ---------------------------------------------------------------------------

interface ChessPiece {
  type: string;
  color: 'w' | 'b';
}

interface ChessInternals {
  _moves(opts?: { legal?: boolean }): RawMove[];
  _makeMove(move: RawMove): void;
  _undoMove(): RawMove | null;
  _isKingAttacked(color: 'w' | 'b'): boolean;
  _board: (ChessPiece | undefined)[];
  _kings: { w: number; b: number };
  _turn: 'w' | 'b';
  _hash: number;
  _halfMoves: number;
}

const FLAG_CAPTURE = 2;
const FLAG_EP = 8;
const FLAG_PROMOTION = 16;
const FLAG_CASTLE_K = 32;
const FLAG_CASTLE_Q = 64;

const FILES = 'abcdefgh';

/** 0x88 square index (a8 = 0 … h1 = 119) → algebraic name. */
export function squareName(sq: number): string {
  return `${FILES[sq & 15]}${8 - (sq >> 4)}`;
}

/** Algebraic name → 0x88 square index. */
export function squareIndex(name: string): number {
  return (8 - Number(name[1])) * 16 + FILES.indexOf(name[0]);
}

class Position {
  private chess: Chess;
  private readonly internal: boolean;
  private hashes: number[] = [];

  constructor(fen: string) {
    this.chess = new Chess(fen);
    const c = this.chess as unknown as Partial<ChessInternals>;
    this.internal =
      typeof c._moves === 'function' &&
      typeof c._makeMove === 'function' &&
      typeof c._undoMove === 'function' &&
      typeof c._isKingAttacked === 'function' &&
      Array.isArray(c._board);
  }

  private get internals(): ChessInternals {
    return this.chess as unknown as ChessInternals;
  }

  legalMoves(): RawMove[] {
    if (this.internal) return this.internals._moves({ legal: true });
    const verbose = this.chess.moves({ verbose: true }) as unknown as Array<{
      color: 'w' | 'b';
      from: string;
      to: string;
      piece: string;
      captured?: string;
      promotion?: string;
      flags: string;
    }>;
    return verbose.map((v) => ({
      color: v.color,
      from: squareIndex(v.from),
      to: squareIndex(v.to),
      piece: v.piece,
      captured: v.captured,
      promotion: v.promotion,
      flags: v.captured ? FLAG_CAPTURE : 1,
    }));
  }

  make(move: RawMove): void {
    if (this.internal) {
      this.internals._makeMove(move);
      this.hashes.push(this.internals._hash);
    } else {
      this.chess.move({ from: squareName(move.from), to: squareName(move.to), promotion: move.promotion });
      this.hashes.push(0);
    }
  }

  unmake(): void {
    this.hashes.pop();
    if (this.internal) this.internals._undoMove();
    else this.chess.undo();
  }

  inCheck(): boolean {
    if (this.internal) return this.internals._isKingAttacked(this.internals._turn);
    return this.chess.inCheck();
  }

  get turn(): 'w' | 'b' {
    return this.chess.turn() as 'w' | 'b';
  }

  halfMoves(): number {
    if (this.internal) return this.internals._halfMoves;
    const parts = this.chess.fen().split(' ');
    return Number(parts[4]) || 0;
  }

  /** True when the current position has already occurred earlier in the search line. */
  isRepetition(): boolean {
    if (!this.internal || this.hashes.length < 3) return false;
    const current = this.hashes[this.hashes.length - 1];
    let seen = 0;
    for (let i = this.hashes.length - 2; i >= 0; i -= 1) {
      if (this.hashes[i] === current) {
        seen += 1;
        if (seen >= 1) return true;
      }
    }
    return false;
  }

  /** Visits every occupied square as (0x88 square, type, color). */
  forEachPiece(visit: (sq: number, type: string, color: 'w' | 'b') => void): void {
    if (this.internal) {
      const board = this.internals._board;
      for (let rank = 0; rank < 8; rank += 1) {
        for (let file = 0; file < 8; file += 1) {
          const sq = rank * 16 + file;
          const piece = board[sq];
          if (piece) visit(sq, piece.type, piece.color);
        }
      }
      return;
    }
    const rows = this.chess.board();
    for (let r = 0; r < 8; r += 1) {
      for (let f = 0; f < 8; f += 1) {
        const cell = rows[r][f];
        if (cell) visit(r * 16 + f, cell.type, cell.color as 'w' | 'b');
      }
    }
  }
}

// ---------------------------------------------------------------------------
// Evaluation
// ---------------------------------------------------------------------------

const VALUE: Record<string, number> = { p: 100, n: 320, b: 330, r: 500, q: 900, k: 0 };

// Piece-square tables, written from White's point of view with rank 8 as the first row.
// Source: the classic "simplified evaluation function" tables (Tomasz Michniewski), public domain.
const PST_PAWN = [
  0, 0, 0, 0, 0, 0, 0, 0, 50, 50, 50, 50, 50, 50, 50, 50, 10, 10, 20, 30, 30, 20, 10, 10, 5, 5, 10, 25, 25, 10, 5, 5, 0, 0, 0, 20, 20, 0,
  0, 0, 5, -5, -10, 0, 0, -10, -5, 5, 5, 10, 10, -20, -20, 10, 10, 5, 0, 0, 0, 0, 0, 0, 0, 0,
];
const PST_KNIGHT = [
  -50, -40, -30, -30, -30, -30, -40, -50, -40, -20, 0, 0, 0, 0, -20, -40, -30, 0, 10, 15, 15, 10, 0, -30, -30, 5, 15, 20, 20, 15, 5, -30, -30, 0,
  15, 20, 20, 15, 0, -30, -30, 5, 10, 15, 15, 10, 5, -30, -40, -20, 0, 5, 5, 0, -20, -40, -50, -40, -30, -30, -30, -30, -40, -50,
];
const PST_BISHOP = [
  -20, -10, -10, -10, -10, -10, -10, -20, -10, 0, 0, 0, 0, 0, 0, -10, -10, 0, 5, 10, 10, 5, 0, -10, -10, 5, 5, 10, 10, 5, 5, -10, -10, 0, 10, 10, 10,
  10, 0, -10, -10, 10, 10, 10, 10, 10, 10, -10, -10, 5, 0, 0, 0, 0, 5, -10, -20, -10, -10, -10, -10, -10, -10, -20,
];
const PST_ROOK = [
  0, 0, 0, 0, 0, 0, 0, 0, 5, 10, 10, 10, 10, 10, 10, 5, -5, 0, 0, 0, 0, 0, 0, -5, -5, 0, 0, 0, 0, 0, 0, -5, -5, 0, 0, 0, 0, 0, 0, -5, -5, 0, 0, 0, 0,
  0, 0, -5, -5, 0, 0, 0, 0, 0, 0, -5, 0, 0, 0, 5, 5, 0, 0, 0,
];
const PST_QUEEN = [
  -20, -10, -10, -5, -5, -10, -10, -20, -10, 0, 0, 0, 0, 0, 0, -10, -10, 0, 5, 5, 5, 5, 0, -10, -5, 0, 5, 5, 5, 5, 0, -5, 0, 0, 5, 5, 5, 5, 0, -5,
  -10, 5, 5, 5, 5, 5, 0, -10, -10, 0, 5, 0, 0, 0, 0, -10, -20, -10, -10, -5, -5, -10, -10, -20,
];
const PST_KING_MID = [
  -30, -40, -40, -50, -50, -40, -40, -30, -30, -40, -40, -50, -50, -40, -40, -30, -30, -40, -40, -50, -50, -40, -40, -30, -30, -40, -40, -50, -50,
  -40, -40, -30, -20, -30, -30, -40, -40, -30, -30, -20, -10, -20, -20, -20, -20, -20, -20, -10, 20, 20, 0, 0, 0, 0, 20, 20, 20, 30, 10, 0, 0, 10,
  30, 20,
];
const PST_KING_END = [
  -50, -40, -30, -20, -20, -30, -40, -50, -30, -20, -10, 0, 0, -10, -20, -30, -30, -10, 20, 30, 30, 20, -10, -30, -30, -10, 30, 40, 40, 30, -10,
  -30, -30, -10, 30, 40, 40, 30, -10, -30, -30, -10, 20, 30, 30, 20, -10, -30, -30, -30, 0, 0, 0, 0, -30, -30, -50, -30, -30, -30, -30, -30, -30,
  -50,
];
/** Passed-pawn bonus indexed by rank row (0 = rank 8). Mirrored for Black. */
const PASSED_BONUS = [0, 80, 45, 25, 12, 6, 3, 0];

const PST: Record<string, number[]> = {
  p: PST_PAWN,
  n: PST_KNIGHT,
  b: PST_BISHOP,
  r: PST_ROOK,
  q: PST_QUEEN,
  k: PST_KING_MID,
};

/** Static evaluation in centipawns from White's point of view. */
export function evaluateWhite(pos: Position): number {
  let score = 0;
  let nonPawnMaterial = 0;
  let whiteBishops = 0;
  let blackBishops = 0;
  let whiteKing = -1;
  let blackKing = -1;
  const whitePawns = [0, 0, 0, 0, 0, 0, 0, 0];
  const blackPawns = [0, 0, 0, 0, 0, 0, 0, 0];
  // Pawn squares are collected for the structure pass below.
  const pawnList: { sq: number; color: 'w' | 'b' }[] = [];

  pos.forEachPiece((sq, type, color) => {
    const row = sq >> 4; // 0 = rank 8
    const file = sq & 15;
    const tableRow = color === 'w' ? row : 7 - row;
    const idx = tableRow * 8 + file;
    const sign = color === 'w' ? 1 : -1;
    if (type === 'k') {
      if (color === 'w') whiteKing = sq;
      else blackKing = sq;
      return;
    }
    let value = VALUE[type] ?? 0;
    if (type === 'n' || type === 'b' || type === 'r' || type === 'q') nonPawnMaterial += value;
    if (type === 'b') {
      if (color === 'w') whiteBishops += 1;
      else blackBishops += 1;
    }
    value += PST[type][idx];
    score += sign * value;
    if (type === 'p') {
      if (color === 'w') whitePawns[file] += 1;
      else blackPawns[file] += 1;
      pawnList.push({ sq, color });
    }
  });

  if (whiteBishops >= 2) score += 30;
  if (blackBishops >= 2) score -= 30;

  // Pawn structure: doubled, isolated, passed.
  for (let f = 0; f < 8; f += 1) {
    if (whitePawns[f] > 1) score -= 14 * (whitePawns[f] - 1);
    if (blackPawns[f] > 1) score += 14 * (blackPawns[f] - 1);
    if (whitePawns[f] > 0 && (f === 0 || whitePawns[f - 1] === 0) && (f === 7 || whitePawns[f + 1] === 0)) score -= 16 * whitePawns[f];
    if (blackPawns[f] > 0 && (f === 0 || blackPawns[f - 1] === 0) && (f === 7 || blackPawns[f + 1] === 0)) score += 16 * blackPawns[f];
  }
  for (const pawn of pawnList) {
    const row = pawn.sq >> 4;
    const file = pawn.sq & 15;
    const enemy = pawn.color === 'w' ? blackPawns : whitePawns;
    let blocked = false;
    for (let df = -1; df <= 1 && !blocked; df += 1) {
      const f = file + df;
      if (f < 0 || f > 7 || enemy[f] === 0) continue;
      // Is there an enemy pawn on this file that is still ahead of (or level with) ours?
      // We only stored counts, so recompute the direction from the pawn list.
      for (const other of pawnList) {
        if (other.color === pawn.color) continue;
        if ((other.sq & 15) !== f) continue;
        const otherRow = other.sq >> 4;
        if (pawn.color === 'w' ? otherRow < row : otherRow > row) {
          blocked = true;
          break;
        }
      }
    }
    if (!blocked) {
      const bonus = PASSED_BONUS[pawn.color === 'w' ? row : 7 - row];
      score += pawn.color === 'w' ? bonus : -bonus;
    }
  }

  // King safety: mid-game table in the opening, end-game table once material thins out.
  const phase = Math.min(1, nonPawnMaterial / 6400);
  if (whiteKing >= 0) {
    const idx = (whiteKing >> 4) * 8 + (whiteKing & 15);
    score += PST_KING_MID[idx] * phase + PST_KING_END[idx] * (1 - phase);
  }
  if (blackKing >= 0) {
    const idx = (7 - (blackKing >> 4)) * 8 + (blackKing & 15);
    score -= PST_KING_MID[idx] * phase + PST_KING_END[idx] * (1 - phase);
  }

  return Math.round(score);
}

/** Evaluation in centipawns from the side to move's point of view. */
export function evaluatePosition(fen: string): number {
  const pos = new Position(fen);
  const white = evaluateWhite(pos);
  if (white === 0) return 0;
  return pos.turn === 'w' ? white : -white;
}

// ---------------------------------------------------------------------------
// Search
// ---------------------------------------------------------------------------

const MATE = 100000;
const INF = 1000000;
const ABORT = { abort: true } as const;

interface SearchCtx {
  pos: Position;
  deadline: number;
  nodes: number;
  now: () => number;
  quiescence: boolean;
  killers: (RawMove | undefined)[];
}

const defaultNow = (): number => (typeof performance !== 'undefined' ? performance.now() : Date.now());

function evalSide(pos: Position): number {
  const white = evaluateWhite(pos);
  if (white === 0) return 0;
  return pos.turn === 'w' ? white : -white;
}

function moveOrderScore(m: RawMove): number {
  let s = 0;
  if (m.captured) s += 1000 + 10 * (VALUE[m.captured] ?? 0) - (VALUE[m.piece] ?? 0);
  if (m.promotion) s += 800 + (VALUE[m.promotion] ?? 0);
  if (m.flags & (FLAG_CASTLE_K | FLAG_CASTLE_Q)) s += 60;
  return s;
}

function orderMoves(moves: RawMove[], ctx: SearchCtx, ply: number): void {
  const killerA = ctx.killers[ply];
  const killerB = ctx.killers[ply + 1];
  const scores = new Map<RawMove, number>();
  for (const m of moves) {
    let s = moveOrderScore(m);
    if (s === 0) {
      if (m === killerA) s = 55;
      else if (m === killerB) s = 50;
    }
    scores.set(m, s);
  }
  moves.sort((a, b) => (scores.get(b) ?? 0) - (scores.get(a) ?? 0));
}

function storeKiller(ctx: SearchCtx, ply: number, m: RawMove): void {
  const a = ctx.killers[ply];
  if (a === m) return;
  ctx.killers[ply + 1] = a;
  ctx.killers[ply] = m;
}

function tick(ctx: SearchCtx): void {
  ctx.nodes += 1;
  if ((ctx.nodes & 1023) === 0 && ctx.now() > ctx.deadline) throw ABORT;
}

function quiesce(ctx: SearchCtx, alpha: number, beta: number, ply: number): number {
  tick(ctx);
  const pos = ctx.pos;
  if (pos.halfMoves() >= 100 || pos.isRepetition()) return 0;
  const inCheck = pos.inCheck();
  let best: number;
  let moves: RawMove[];
  if (inCheck) {
    // In check: search every evasion so we never stand pat while the king is attacked.
    best = -INF;
    moves = pos.legalMoves();
    if (moves.length === 0) return -(MATE - ply);
    orderMoves(moves, ctx, ply);
  } else {
    const stand = evalSide(pos);
    if (stand >= beta) return stand;
    if (stand > alpha) alpha = stand;
    best = stand;
    if (ply > 48) return stand;
    moves = pos.legalMoves().filter((m) => Boolean(m.captured) || Boolean(m.promotion));
    if (moves.length === 0) return best;
    orderMoves(moves, ctx, ply);
  }
  for (let i = 0; i < moves.length; i += 1) {
    const m = moves[i];
    pos.make(m);
    let score: number;
    try {
      score = -quiesce(ctx, -beta, -alpha, ply + 1);
    } finally {
      pos.unmake();
    }
    if (score > best) best = score;
    if (score > alpha) alpha = score;
    if (alpha >= beta) break;
  }
  return best;
}

function negamax(ctx: SearchCtx, depth: number, alpha: number, beta: number, ply: number): number {
  tick(ctx);
  const pos = ctx.pos;
  if (pos.halfMoves() >= 100 || pos.isRepetition()) return 0;
  const inCheck = pos.inCheck();
  if (inCheck && ctx.quiescence && ply < 36) depth += 1; // check extension
  if (depth <= 0) {
    if (ctx.quiescence) return quiesce(ctx, alpha, beta, ply);
    return evalSide(pos);
  }
  const moves = pos.legalMoves();
  if (moves.length === 0) return inCheck ? -(MATE - ply) : 0;
  orderMoves(moves, ctx, ply);
  let best = -INF;
  for (let i = 0; i < moves.length; i += 1) {
    const m = moves[i];
    pos.make(m);
    let score: number;
    try {
      score = -negamax(ctx, depth - 1, -beta, -alpha, ply + 1);
    } finally {
      pos.unmake();
    }
    if (score > best) best = score;
    if (score > alpha) alpha = score;
    if (alpha >= beta) {
      if (!m.captured && !m.promotion) storeKiller(ctx, ply, m);
      break;
    }
  }
  return best;
}

// ---------------------------------------------------------------------------
// PRNG (mulberry32) – small, fast, seedable
// ---------------------------------------------------------------------------

export function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// ---------------------------------------------------------------------------
// Public entry point
// ---------------------------------------------------------------------------

function toBotMove(fen: string, move: RawMove, score: number, depth: number, nodes: number, timeMs: number): BotMove {
  const from = squareName(move.from);
  const to = squareName(move.to);
  const promotion = move.promotion as PromotionPiece | undefined;
  // chess.js produces the SAN for us on a throw-away position.
  const chess = new Chess(fen);
  const made = chess.move({ from, to, promotion });
  const san = made ? (made as unknown as { san: string }).san : `${from}${to}`;
  const result: BotMove = { from, to, san, score, depth, nodes, timeMs: Math.round(timeMs) };
  if (promotion) result.promotion = promotion;
  return result;
}

/**
 * Picks a move for the side to move in `fen`. Returns null when the position is terminal.
 * Deterministic for a given (fen, level, seed, now) — the controller passes a random seed.
 */
export function chooseMove(fen: string, opts: BotOptions): BotMove | null {
  const clock = opts.now ?? defaultNow;
  const started = clock();
  const spec = BOT_LEVELS[opts.level];
  const budget = Math.max(10, opts.timeMs ?? spec.timeMs);
  const pos = new Position(fen);
  const rootMoves = pos.legalMoves();
  if (rootMoves.length === 0) return null;
  const seed = opts.seed ?? (Date.now() ^ Math.floor(Math.random() * 0xffffffff)) >>> 0;
  const rng = mulberry32(seed);
  if (rootMoves.length === 1) return toBotMove(fen, rootMoves[0], 0, 0, 0, clock() - started);

  // Weaker levels occasionally play a random legal move — the classic beginner blunder.
  if (spec.blunder > 0 && rng() < spec.blunder) {
    const pick = rootMoves[Math.floor(rng() * rootMoves.length)];
    return toBotMove(fen, pick, 0, 0, 0, clock() - started);
  }

  const ctx: SearchCtx = { pos, deadline: started + budget, nodes: 0, now: clock, quiescence: spec.quiescence, killers: [] };
  let ordered = [...rootMoves].sort((a, b) => moveOrderScore(b) - moveOrderScore(a));
  let best: { m: RawMove; score: number }[] = ordered.map((m) => ({ m, score: 0 }));
  let completedDepth = 0;

  for (let depth = 1; depth <= spec.maxDepth; depth += 1) {
    const iter: { m: RawMove; score: number }[] = [];
    try {
      for (let i = 0; i < ordered.length; i += 1) {
        const m = ordered[i];
        pos.make(m);
        let score: number;
        try {
          score = -negamax(ctx, depth - 1, -INF, INF, 1);
        } finally {
          pos.unmake();
        }
        iter.push({ m, score });
        if (depth > 1 && clock() > ctx.deadline) throw ABORT;
      }
    } catch (error) {
      if (error !== ABORT) throw error;
      // Out of time mid-iteration: keep a result only if it is already better than the last
      // completed depth, otherwise discard the partial iteration.
      if (iter.length > 0 && completedDepth > 0) {
        iter.sort((a, b) => b.score - a.score);
        if (iter[0].score > best[0].score) best = iter;
      }
      break;
    }
    iter.sort((a, b) => b.score - a.score);
    best = iter;
    completedDepth = depth;
    ordered = [iter[0].m, ...ordered.filter((m) => m !== iter[0].m)];
    if (Math.abs(iter[0].score) > MATE - 1000) break; // a forced mate is on the board
    if (clock() > ctx.deadline) break;
  }

  const top = best[0];
  let choice = top;
  if (spec.noise > 0) {
    const pool = best.filter((entry) => entry.score >= top.score - spec.noise);
    if (pool.length > 1) choice = pool[Math.floor(rng() * pool.length)];
  } else if (best.length > 1) {
    // Equal-scoring moves: pick one at random so the bot does not always open the same way.
    const pool = best.filter((entry) => entry.score === top.score);
    if (pool.length > 1) choice = pool[Math.floor(rng() * pool.length)];
  }

  return toBotMove(fen, choice.m, choice.score, completedDepth, ctx.nodes, clock() - started);
}
