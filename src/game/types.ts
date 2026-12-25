export type PieceType = 'p' | 'n' | 'b' | 'r' | 'q' | 'k';
export type PieceColor = 'w' | 'b';
export type PromotionPiece = 'q' | 'r' | 'b' | 'n';
export type SquareName = string;

export interface PieceOnBoard {
  square: SquareName;
  type: PieceType;
  color: PieceColor;
}

export interface MoveInfo {
  from: SquareName;
  to: SquareName;
  color: PieceColor;
  piece: PieceType;
  captured?: PieceType;
  capturedSquare?: SquareName;
  promotion?: PromotionPiece;
  flags: string;
  san: string;
  before: string;
  after: string;
  rookFrom?: SquareName;
  rookTo?: SquareName;
  isCapture: boolean;
  isEnPassant: boolean;
  isCastle: boolean;
  isPromotion: boolean;
  givesCheck: boolean;
  givesCheckmate: boolean;
}

export type GameOverReason =
  | 'checkmate'
  | 'stalemate'
  | 'insufficient-material'
  | 'threefold-repetition'
  | 'fifty-move-rule'
  | 'draw';

export interface GameStatus {
  turn: PieceColor;
  inCheck: boolean;
  checkSquare: SquareName | null;
  isCheckmate: boolean;
  isStalemate: boolean;
  isDraw: boolean;
  isGameOver: boolean;
  drawReason: GameOverReason | null;
  reason: GameOverReason | null;
  winner: PieceColor | null;
  kingSquare: Record<PieceColor, SquareName | null>;
}

export interface CapturedSummary {
  /** Black pieces captured by White. */
  byWhite: PieceType[];
  /** White pieces captured by Black. */
  byBlack: PieceType[];
}

export interface MoveRequest {
  from: SquareName;
  to: SquareName;
  promotion?: PromotionPiece;
}

export type NoticeKind = 'check' | 'checkmate' | 'stalemate' | 'draw' | 'promotion' | 'info';

export interface Notice {
  id: number;
  kind: NoticeKind;
  text: string;
  detail?: string;
}

export type GamePhase = 'menu' | 'playing' | 'gameover';
/** Game modes: local pass-and-play, solo vs the chess bot, or online lobby. */
export type GameMode = 'local' | 'solo' | 'online';
/** Bot difficulty. */
export type BotLevel = 'low' | 'medium' | 'expert';
export type CameraView = 'menu' | 'board' | 'combat' | 'victory';
export type CameraPreset = 'default' | 'tactical' | 'dramatic';
export type GraphicsQuality = 'low' | 'medium' | 'high';

export interface GameSettings {
  sound: boolean;
  music: boolean;
  sfxVolume: number;
  musicVolume: number;
  cinematics: boolean;
  quality: GraphicsQuality;
  showHints: boolean;
  boardLabels: boolean;
}

export const PIECE_NAMES: Record<PieceType, string> = {
  p: 'Infantry',
  n: 'Cavalry',
  b: 'Battle Cleric',
  r: 'Siege Guardian',
  q: 'Royal Commander',
  k: 'Royal Champion',
};

export const PIECE_FULL_NAMES: Record<PieceType, string> = {
  p: 'Infantry',
  n: 'Cavalry',
  b: 'Battle Cleric',
  r: 'Siege Guardian',
  q: 'Royal Commander',
  k: 'Royal Champion',
};

export const PIECE_VALUES: Record<PieceType, number> = {
  p: 1,
  n: 3,
  b: 3,
  r: 5,
  q: 9,
  k: 0,
};

export const PIECE_GLYPHS: Record<PieceType, { w: string; b: string }> = {
  p: { w: '♙', b: '♟' },
  n: { w: '♘', b: '♞' },
  b: { w: '♗', b: '♝' },
  r: { w: '♖', b: '♜' },
  q: { w: '♕', b: '♛' },
  k: { w: '♔', b: '♚' },
};

export const PIECE_LORE: Record<PieceType, string> = {
  p: 'Frontline sword and shield. Holds the line and strikes the killing blow.',
  n: 'Armored horse and rider. Leaps the line in an L-shaped charge.',
  b: 'War-priest of the battlefield. Channels a searing bolt across the field.',
  r: 'A walking fortress. Slow to move, devastating on impact.',
  q: 'The royal blade. Fast, elegant, and relentless in close combat.',
  k: 'The heart of the army. If the king falls, the kingdom falls with him.',
};

export const INITIAL_COUNTS: Record<PieceType, number> = {
  p: 8,
  n: 2,
  b: 2,
  r: 2,
  q: 1,
  k: 1,
};
