import { create } from 'zustand';
import type { Chess } from 'chess.js';
import {
  applyMove,
  createChess,
  findLegalMove,
  getCaptured,
  getHistory,
  getLegalTargets,
  getStatus,
  needsPromotion,
  toMoveInfo,
  undoMove,
} from './chessEngine.ts';
import type {
  BotLevel,
  CameraPreset,
  CameraView,
  CapturedSummary,
  GameMode,
  GamePhase,
  GameSettings,
  GameStatus,
  MoveInfo,
  Notice,
  PieceColor,
  PieceType,
  PromotionPiece,
  SquareName,
} from './types.ts';
import { PIECE_NAMES } from './types.ts';
import { buildSequence, type BattleSequence } from './sequence.ts';
import { isSquareName, squareToBoardPoint } from '../utils/boardCoordinates.ts';
import { netBridge, type RemoteMove } from '../net/bridge.ts';

export interface PendingPromotion {
  from: SquareName;
  to: SquareName;
}

export type RemoteMoveResult = 'applied' | 'queued' | 'rejected' | 'ignored';

export interface GameStore {
  chess: Chess;
  revision: number;
  phase: GamePhase;
  selected: SquareName | null;
  legalTargets: SquareName[];
  pendingPromotion: PendingPromotion | null;
  lastMove: MoveInfo | null;
  history: MoveInfo[];
  status: GameStatus;
  captured: CapturedSummary;
  activeSequence: BattleSequence | null;
  showVictory: boolean;
  notice: Notice | null;
  settings: GameSettings;
  cameraView: CameraView;
  cameraPreset: CameraPreset;
  cameraFocus: [number, number];
  cameraNonce: number;

  /** local = two players on one device, solo = human vs bot, online = lobby match. */
  mode: GameMode;
  /** Solo mode: selected difficulty. */
  botLevel: BotLevel | null;
  /** Solo mode: the colour the human plays. */
  playerColor: PieceColor;
  /** Online mode: the colour the local player controls (host = White, guest = Black). */
  onlineColor: PieceColor | null;
  /** Solo mode: the bot is currently calculating its reply. */
  botThinking: boolean;
  /** Online mode: opponent moves that arrived while a cinematic was still playing. */
  remoteQueue: RemoteMove[];
  /** Online mode: a rematch was requested and we are waiting for the opponent. */
  rematchRequested: boolean;

  startGame: () => void;
  startSolo: (level: BotLevel, playerColor?: PieceColor) => void;
  startOnline: (color: PieceColor) => void;
  restart: () => void;
  returnToMenu: () => void;
  selectSquare: (square: SquareName) => void;
  attemptMove: (from: SquareName, to: SquareName, promotion?: PromotionPiece) => 'moved' | 'promotion' | 'illegal' | 'locked';
  /** Solo: plays the bot's reply. Like attemptMove, but for the bot's colour and only on the bot's turn. */
  applyBotMove: (from: SquareName, to: SquareName, promotion?: PromotionPiece) => 'moved' | 'promotion' | 'illegal' | 'locked';
  choosePromotion: (piece: PromotionPiece) => 'moved' | 'promotion' | 'illegal' | 'locked';
  cancelPromotion: () => void;
  completeSequence: (id: string) => void;
  undo: () => boolean;
  /** Online: apply a move that the opponent played. */
  applyRemoteMove: (move: RemoteMove) => RemoteMoveResult;
  /** Online: load a position from the host's SAN move list (start, resync, rejoin). */
  syncFromHistory: (moves: string[]) => boolean;
  /** Online: ask the opponent for a rematch (local, solo: restart immediately). */
  requestRematch: () => void;
  /** Online: the opponent asked for a rematch — reset the board and confirm. */
  acceptRematch: () => void;
  /** Online: the opponent accepted our rematch request — reset the board. */
  confirmRematch: () => void;
  setBotThinking: (thinking: boolean) => void;
  clearNotice: (id?: number) => void;
  setSetting: <K extends keyof GameSettings>(key: K, value: GameSettings[K]) => void;
  setCameraView: (view: CameraView, focus?: [number, number]) => void;
  setCameraPreset: (preset: CameraPreset) => void;
}

export const DEFAULT_SETTINGS: GameSettings = {
  sound: true,
  music: true,
  sfxVolume: 0.7,
  musicVolume: 0.45,
  cinematics: true,
  quality: 'high',
  showHints: true,
  boardLabels: true,
};

const SETTINGS_KEY = 'war-of-kings-settings-v1';

function loadSettings(): GameSettings {
  try {
    if (typeof localStorage === 'undefined') return { ...DEFAULT_SETTINGS };
    const raw = localStorage.getItem(SETTINGS_KEY);
    if (!raw) return { ...DEFAULT_SETTINGS };
    const parsed = JSON.parse(raw) as Partial<GameSettings>;
    return { ...DEFAULT_SETTINGS, ...parsed };
  } catch {
    return { ...DEFAULT_SETTINGS };
  }
}

function persistSettings(settings: GameSettings): void {
  try {
    if (typeof localStorage === 'undefined') return;
    localStorage.setItem(SETTINGS_KEY, JSON.stringify(settings));
  } catch {
    // Storage can be unavailable in private mode; settings still work for this session.
  }
}

let noticeCounter = 0;
function nextNoticeId(): number {
  noticeCounter += 1;
  return noticeCounter;
}

function derive(chess: Chess): {
  status: GameStatus;
  history: MoveInfo[];
  captured: CapturedSummary;
  lastMove: MoveInfo | null;
} {
  const status = getStatus(chess);
  const history = getHistory(chess);
  return {
    status,
    history,
    captured: getCaptured(chess),
    lastMove: history.length ? history[history.length - 1] : null,
  };
}

export function drawReasonLabel(status: GameStatus): string {
  switch (status.reason) {
    case 'checkmate':
      return 'Checkmate';
    case 'stalemate':
      return 'Stalemate — no legal moves remain';
    case 'insufficient-material':
      return 'Draw by insufficient material';
    case 'threefold-repetition':
      return 'Draw by threefold repetition';
    case 'fifty-move-rule':
      return 'Draw by the fifty-move rule';
    default:
      return 'The battle ends in a draw';
  }
}

export function victoryHeadline(status: GameStatus): { title: string; subtitle: string } {
  if (status.isCheckmate && status.winner) {
    return {
      title: status.winner === 'w' ? 'WHITE REIGNS' : 'BLACK REIGNS',
      subtitle: 'Checkmate — the enemy king has fallen',
    };
  }
  if (status.isStalemate) return { title: 'STALEMATE', subtitle: 'No legal moves remain. The field is held in balance.' };
  if (status.isDraw) return { title: 'DRAW', subtitle: drawReasonLabel(status) };
  return { title: 'BATTLE ENDED', subtitle: drawReasonLabel(status) };
}

/** During a battle sequence the mover is still shown as the active side until the animation ends. */
export function displayTurn(state: Pick<GameStore, 'activeSequence' | 'status'>): PieceColor {
  return state.activeSequence ? state.activeSequence.move.color : state.status.turn;
}

export function isInputLocked(state: Pick<GameStore, 'phase' | 'activeSequence' | 'pendingPromotion' | 'showVictory'>): boolean {
  return state.phase !== 'playing' || Boolean(state.activeSequence) || Boolean(state.pendingPromotion) || state.showVictory;
}

/** The colour the local player controls, or null when both sides are local (pass-and-play). */
export function controlledColor(state: Pick<GameStore, 'mode' | 'playerColor' | 'onlineColor'>): PieceColor | null {
  if (state.mode === 'solo') return state.playerColor;
  if (state.mode === 'online') return state.onlineColor;
  return null;
}

/** True when the local player may act right now (ignores cinematics / promotions). */
export function isLocalTurn(state: Pick<GameStore, 'mode' | 'playerColor' | 'onlineColor' | 'status'>): boolean {
  const mine = controlledColor(state);
  return !mine || state.status.turn === mine;
}

const initialChess = createChess();
const initialDerived = derive(initialChess);

export const useGameStore = create<GameStore>()((set, get) => {
  /** State for a brand-new battle on the current chess instance. */
  const freshGame = (state: GameStore): Partial<GameStore> => {
    state.chess.reset();
    const derived = derive(state.chess);
    return {
      ...derived,
      revision: state.revision + 1,
      phase: 'playing',
      selected: null,
      legalTargets: [],
      pendingPromotion: null,
      activeSequence: null,
      showVictory: false,
      notice: null,
      cameraView: 'board',
      cameraPreset: 'default',
      cameraFocus: [0, 0],
      cameraNonce: state.cameraNonce + 1,
      botThinking: false,
      remoteQueue: [],
      rematchRequested: false,
    };
  };

  /**
   * Commits a legal move that is already on the chess instance: derives state, builds the battle
   * sequence and starts it. Shared by local/solo moves, bot moves and remote online moves.
   */
  const commitMove = (state: GameStore, made: ReturnType<typeof applyMove> & object): MoveInfo => {
    const chess = state.chess;
    const moveInfo = toMoveInfo(made);
    const status = getStatus(chess);
    const history = getHistory(chess);
    const captured = getCaptured(chess);

    const sequence = buildSequence(moveInfo, {
      check: status.inCheck && !status.isCheckmate,
      checkmate: status.isCheckmate,
      checkSquare: status.checkSquare,
      checkmateKingSquare: status.isCheckmate ? status.kingSquare[status.turn] : null,
    });

    let notice: Notice | null = null;
    if (!status.isCheckmate && status.inCheck) {
      notice = {
        id: nextNoticeId(),
        kind: 'check',
        text: 'CHECK',
        detail: `${status.turn === 'w' ? 'White' : 'Black'} king is under attack`,
      };
    } else if (moveInfo.isPromotion && moveInfo.promotion) {
      notice = {
        id: nextNoticeId(),
        kind: 'promotion',
        text: 'PROMOTION',
        detail: `Infantry raised to ${PIECE_NAMES[moveInfo.promotion]}`,
      };
    }

    const cameraView: CameraView = sequence.camera.mode === 'combat' ? 'combat' : state.cameraView;
    set({
      revision: state.revision + 1,
      lastMove: moveInfo,
      history,
      status,
      captured,
      selected: null,
      legalTargets: [],
      pendingPromotion: null,
      activeSequence: sequence,
      notice,
      cameraView,
      cameraFocus: sequence.camera.mode === 'combat' ? sequence.camera.focus : state.cameraFocus,
      cameraNonce: state.cameraNonce + 1,
    });
    return moveInfo;
  };

  /** Applies an opponent's move to the live position (no network echo). */
  const applyIncoming = (state: GameStore, move: RemoteMove): boolean => {
    if (isInputLocked(state)) return false;
    const chess = state.chess;
    let request: { from: SquareName; to: SquareName; promotion?: PromotionPiece } | null = null;
    if (isSquareName(move.from) && isSquareName(move.to) && findLegalMove(chess, move.from, move.to, move.promotion)) {
      request = { from: move.from, to: move.to, promotion: move.promotion };
    } else if (move.san) {
      // Fallback: resolve by SAN (covers any coordinate mismatch).
      const verbose = chess.moves({ verbose: true }) as unknown as Array<{ san: string; from: string; to: string; promotion?: PromotionPiece }>;
      const bare = (x: string) => x.replace(/[+#]$/, '');
      const found = verbose.find((m) => m.san === move.san || bare(m.san) === bare(move.san ?? ''));
      if (found) request = { from: found.from, to: found.to, promotion: found.promotion };
    }
    if (!request) return false;
    const made = applyMove(chess, request);
    if (!made) return false;
    commitMove(state, made);
    return true;
  };

  return {
    chess: initialChess,
    revision: 0,
    phase: 'menu',
    selected: null,
    legalTargets: [],
    pendingPromotion: null,
    lastMove: initialDerived.lastMove,
    history: initialDerived.history,
    status: initialDerived.status,
    captured: initialDerived.captured,
    activeSequence: null,
    showVictory: false,
    notice: null,
    settings: loadSettings(),
    cameraView: 'menu',
    cameraPreset: 'default',
    cameraFocus: [0, 0],
    cameraNonce: 0,
    mode: 'local',
    botLevel: null,
    playerColor: 'w',
    onlineColor: null,
    botThinking: false,
    remoteQueue: [],
    rematchRequested: false,

    startGame: () => {
      const state = get();
      set({ ...freshGame(state), mode: 'local', botLevel: null, playerColor: 'w', onlineColor: null });
    },

    startSolo: (level, playerColor = 'w') => {
      const state = get();
      set({ ...freshGame(state), mode: 'solo', botLevel: level, playerColor, onlineColor: null });
    },

    startOnline: (color) => {
      const state = get();
      set({ ...freshGame(state), mode: 'online', botLevel: null, playerColor: 'w', onlineColor: color });
    },

    restart: () => {
      const state = get();
      if (state.mode === 'online') {
        get().requestRematch();
        return;
      }
      set(freshGame(state));
    },

    returnToMenu: () => {
      const state = get();
      if (state.mode === 'online') netBridge.onLeave?.();
      set({
        phase: 'menu',
        selected: null,
        legalTargets: [],
        pendingPromotion: null,
        activeSequence: null,
        showVictory: false,
        notice: null,
        cameraView: 'menu',
        cameraFocus: [0, 0],
        cameraNonce: state.cameraNonce + 1,
        mode: 'local',
        botLevel: null,
        onlineColor: null,
        botThinking: false,
        remoteQueue: [],
        rematchRequested: false,
      });
    },

    selectSquare: (square) => {
      const state = get();
      if (isInputLocked(state)) return;
      if (!isSquareName(square)) return;

      const chess = state.chess;
      const piece = chess.get(square as never) as { type: PieceType; color: PieceColor } | undefined;

      if (state.selected && state.legalTargets.includes(square)) {
        const result = state.attemptMove(state.selected, square);
        if (result === 'moved' || result === 'promotion') return;
      }

      const mine = controlledColor(state);
      if (piece && piece.color === state.status.turn && (!mine || piece.color === mine)) {
        if (state.selected === square) {
          set({ selected: null, legalTargets: [] });
          return;
        }
        set({ selected: square, legalTargets: getLegalTargets(chess, square) });
        return;
      }

      if (state.selected) set({ selected: null, legalTargets: [] });
    },

    attemptMove: (from, to, promotion) => {
      const state = get();
      if (isInputLocked(state)) return 'locked';
      const chess = state.chess;
      const piece = chess.get(from as never) as { type: PieceType; color: PieceColor } | undefined;
      if (!piece || piece.color !== state.status.turn) return 'illegal';
      // Solo / online: only the local player's own colour may be moved.
      const mine = controlledColor(state);
      if (mine && piece.color !== mine) return 'illegal';
      if (!isSquareName(to)) return 'illegal';

      if (!promotion && needsPromotion(chess, from, to)) {
        const legalPromotion = findLegalMove(chess, from, to, 'q');
        if (!legalPromotion) return 'illegal';
        set({ pendingPromotion: { from, to } });
        return 'promotion';
      }

      const legal = findLegalMove(chess, from, to, promotion);
      if (!legal) return 'illegal';

      const made = applyMove(chess, { from, to, promotion });
      if (!made) return 'illegal';
      const moveInfo = commitMove(state, made);
      if (state.mode === 'online') netBridge.onLocalMove?.(moveInfo);
      return 'moved';
    },

    applyBotMove: (from, to, promotion) => {
      const state = get();
      // Only in solo mode, only for the side the human does not control, only on its turn.
      if (state.mode !== 'solo') return 'illegal';
      if (state.status.turn === state.playerColor) return 'illegal';
      if (isInputLocked(state)) return 'locked';
      const chess = state.chess;
      const piece = chess.get(from as never) as { type: PieceType; color: PieceColor } | undefined;
      if (!piece || piece.color !== state.status.turn) return 'illegal';
      if (!isSquareName(to)) return 'illegal';
      // The engine always names a promotion piece; default to a queen if one is ever missing.
      const promo = promotion ?? (needsPromotion(chess, from, to) ? 'q' : undefined);
      const legal = findLegalMove(chess, from, to, promo);
      if (!legal) return 'illegal';
      const made = applyMove(chess, { from, to, promotion: promo });
      if (!made) return 'illegal';
      commitMove(state, made);
      return 'moved';
    },

    choosePromotion: (piece) => {
      const pending = get().pendingPromotion;
      if (!pending) return 'illegal';
      if (piece !== 'q' && piece !== 'r' && piece !== 'b' && piece !== 'n') return 'illegal';
      set({ pendingPromotion: null });
      return get().attemptMove(pending.from, pending.to, piece);
    },

    cancelPromotion: () => {
      if (get().pendingPromotion) set({ pendingPromotion: null });
    },

    completeSequence: (id) => {
      const state = get();
      if (!state.activeSequence || state.activeSequence.id !== id) return;
      const status = state.status;
      const next: Partial<GameStore> = {
        activeSequence: null,
        revision: state.revision + 1,
        cameraNonce: state.cameraNonce + 1,
      };

      if (status.isGameOver) {
        next.phase = 'gameover';
        next.showVictory = true;
        next.selected = null;
        next.legalTargets = [];
        next.remoteQueue = [];
        if (status.isCheckmate) {
          const kingSquare = status.kingSquare[status.turn];
          next.notice = {
            id: nextNoticeId(),
            kind: 'checkmate',
            text: 'CHECKMATE',
            detail: `${status.winner === 'w' ? 'White' : 'Black'} has claimed the crown`,
          };
          next.cameraView = 'victory';
          next.cameraFocus = kingSquare
            ? [squareToBoardPoint(kingSquare).x, squareToBoardPoint(kingSquare).z]
            : state.cameraFocus;
        } else {
          next.notice = {
            id: nextNoticeId(),
            kind: status.isStalemate ? 'stalemate' : 'draw',
            text: status.isStalemate ? 'STALEMATE' : 'DRAW',
            detail: drawReasonLabel(status),
          };
          next.cameraView = 'board';
          next.cameraFocus = [0, 0];
        }
      } else {
        next.cameraView = 'board';
        next.cameraFocus = [0, 0];
      }

      set(next);

      // Online: an opponent move that arrived mid-cinematic is played now.
      const fresh = get();
      if (fresh.phase === 'playing' && !fresh.showVictory && fresh.remoteQueue.length > 0) {
        const [first, ...rest] = fresh.remoteQueue;
        set({ remoteQueue: rest });
        applyIncoming(get(), first);
      }
    },

    undo: () => {
      const state = get();
      if (state.activeSequence || state.pendingPromotion) return false;
      // Online matches cannot be rewound unilaterally.
      if (state.mode === 'online') return false;
      if (state.chess.history().length === 0) return false;
      const undone = undoMove(state.chess);
      if (!undone) return false;
      // Solo: undo back to the human's turn (the bot's reply is undone together with our move).
      if (state.mode === 'solo') {
        while (state.chess.turn() !== state.playerColor && state.chess.history().length > 0) {
          if (!undoMove(state.chess)) break;
        }
      }
      const derived = derive(state.chess);
      set({
        ...derived,
        revision: state.revision + 1,
        phase: 'playing',
        selected: null,
        legalTargets: [],
        pendingPromotion: null,
        activeSequence: null,
        showVictory: false,
        notice: null,
        cameraView: 'board',
        cameraFocus: [0, 0],
        cameraNonce: state.cameraNonce + 1,
        botThinking: false,
        rematchRequested: false,
      });
      return true;
    },

    applyRemoteMove: (move) => {
      const state = get();
      if (state.mode !== 'online') return 'ignored';
      if (isInputLocked(state)) {
        // Drop exact duplicates (a retained state replay or a repeated publish).
        const dup = state.remoteQueue.some((q) => q.from === move.from && q.to === move.to && q.promotion === move.promotion && q.san === move.san);
        if (!dup) set({ remoteQueue: [...state.remoteQueue, move] });
        return 'queued';
      }
      const ok = applyIncoming(state, move);
      if (!ok) netBridge.onDesync?.();
      return ok ? 'applied' : 'rejected';
    },

    syncFromHistory: (moves) => {
      const state = get();
      if (state.activeSequence || state.pendingPromotion) return false;
      // Validate on a scratch board first: a corrupt move list must never disturb the live position.
      const probe = createChess();
      for (const san of moves) {
        try {
          if (!probe.move(san)) return false;
        } catch {
          return false;
        }
      }
      const chess = state.chess;
      chess.reset();
      for (const san of moves) chess.move(san);
      const derived = derive(chess);
      set({
        ...derived,
        revision: state.revision + 1,
        phase: 'playing',
        selected: null,
        legalTargets: [],
        pendingPromotion: null,
        activeSequence: null,
        showVictory: false,
        notice: null,
        cameraView: 'board',
        cameraFocus: [0, 0],
        cameraNonce: state.cameraNonce + 1,
        botThinking: false,
        remoteQueue: [],
        rematchRequested: false,
      });
      return true;
    },

    requestRematch: () => {
      const state = get();
      if (state.mode !== 'online') {
        set(freshGame(state));
        return;
      }
      if (state.rematchRequested) return;
      set({ rematchRequested: true });
      netBridge.onRematchRequest?.();
    },

    acceptRematch: () => {
      const state = get();
      set(freshGame(state));
    },

    confirmRematch: () => {
      const state = get();
      set(freshGame(state));
    },

    setBotThinking: (thinking) => {
      if (get().botThinking !== thinking) set({ botThinking: thinking });
    },

  clearNotice: (id) => {
    const notice = get().notice;
    if (!notice) return;
    if (id === undefined || notice.id === id) set({ notice: null });
  },

  setSetting: (key, value) => {
    const settings = { ...get().settings, [key]: value };
    persistSettings(settings);
    set({ settings });
  },

  setCameraView: (view, focus) => {
    const state = get();
    set({
      cameraView: view,
      cameraFocus: focus ?? (view === 'board' ? [0, 0] : state.cameraFocus),
      cameraNonce: state.cameraNonce + 1,
    });
  },

  setCameraPreset: (preset) => {
    const state = get();
    set({
      cameraPreset: preset,
      cameraView: state.phase === 'menu' ? 'menu' : state.cameraView === 'victory' ? 'victory' : 'board',
      cameraFocus: state.cameraView === 'victory' ? state.cameraFocus : [0, 0],
      cameraNonce: state.cameraNonce + 1,
    });
  },
  };
});
