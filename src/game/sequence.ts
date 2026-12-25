import type { MoveInfo, PieceColor, PieceType } from './types.ts';
import {
  baseHeading,
  headingToward,
  knightPath,
  lerpPoint,
  pointDistance,
  samplePolyline,
  squareToBoardPoint,
  type BoardPoint,
} from '../utils/boardCoordinates.ts';

export type SequenceKind = 'move' | 'capture' | 'checkmate';
export type SequencePath = 'line' | 'knight' | 'ranged';
export type EffectKind =
  | 'sparks'
  | 'slash'
  | 'clash'
  | 'holy'
  | 'shockwave'
  | 'dust'
  | 'hoof'
  | 'royal'
  | 'promote'
  | 'check';
export type SoundName =
  | 'select'
  | 'move'
  | 'horse'
  | 'swing'
  | 'clash'
  | 'heavy'
  | 'holy'
  | 'death'
  | 'check'
  | 'victory'
  | 'defeat'
  | 'promote'
  | 'castle';

export interface SequenceCue {
  at: number;
  sound?: SoundName;
  effect?: EffectKind;
  /** Board point [x, z] where the effect or sound is anchored. */
  position?: [number, number];
  intensity?: number;
  /** Camera-shake strength for this moment (0 = none). Read by CameraRig. */
  shake?: number;
}

export interface SequencePhases {
  approachStart: number;
  approachEnd: number;
  strikeStart: number;
  impactAt: number;
  deathStart: number;
  deathEnd: number;
  settleStart: number;
  settleEnd: number;
  royalStart?: number;
  royalFallAt?: number;
  royalEnd?: number;
  // Fine-grained beats of a capture duel (undefined for quiet moves).
  windup1End?: number;
  contact1?: number;
  counterStart?: number;
  contact2?: number;
  windup2End?: number;
  contact3?: number;
  victoryEnd?: number;
}

/** Detailed timeline of a capture duel: a real exchange of blows, not a single dash. */
export interface DuelPlan {
  /** The battle cleric fights at range with holy bolts. */
  ranged: boolean;
  /** False on checkmate captures, where the counter-exchange is skipped to leave room for the royal beat. */
  hasCounter: boolean;
  /** The defender's square in board space (differs from `to` for en passant). */
  target: [number, number];
  /** Unit vector from the attacker's start toward the defender. */
  dir: [number, number];
  /** Where the attacker takes their stand in front of the defender. */
  stage: [number, number];
  /** World-space anchors for the three clashes and for the fallen defender. */
  anchors: {
    contact1: [number, number];
    contact2: [number, number];
    contact3: [number, number];
    fallen: [number, number];
  };
  times: {
    approachEnd: number;
    windup1End: number;
    contact1: number;
    reboundEnd: number;
    counterStart: number;
    contact2: number;
    parryEnd: number;
    windup2End: number;
    contact3: number;
    victoryStart: number;
    victoryEnd: number;
  };
  lunge1: number;
  lunge2: number;
  counterStep: number;
  /** Lateral dodge direction (+1 / -1) used when the attacker slips the counter-attack. */
  dodge: number;
}

export interface BattleSequence {
  id: string;
  kind: SequenceKind;
  move: MoveInfo;
  path: SequencePath;
  ranged: boolean;
  attacker: {
    piece: PieceType;
    color: PieceColor;
    from: string;
    to: string;
    fromPos: [number, number];
    toPos: [number, number];
  };
  defender?: {
    piece: PieceType;
    color: PieceColor;
    square: string;
    pos: [number, number];
  };
  secondary?: {
    piece: 'r';
    color: PieceColor;
    from: string;
    to: string;
  };
  checkmate?: {
    loser: PieceColor;
    winner: PieceColor;
    kingSquare: string;
    kingPos: [number, number];
  };
  /** Present for every capture (including capture checkmates). */
  duel?: DuelPlan;
  duration: number;
  phases: SequencePhases;
  camera: {
    mode: 'none' | 'combat';
    focus: [number, number];
    royalFocus?: [number, number];
  };
  cues: SequenceCue[];
}

export interface BuildSequenceOptions {
  check?: boolean;
  checkmate?: boolean;
  checkSquare?: string | null;
  checkmateKingSquare?: string | null;
}

export interface Pose {
  x: number;
  y: number;
  z: number;
  rotX: number;
  rotY: number;
  rotZ: number;
  scale: number;
  /** Non-uniform squash & stretch: > 0 crouches (wider, lower), < 0 stretches tall. */
  squash: number;
  opacity: number;
  visible: boolean;
}

export interface SequenceFrame {
  attacker: Pose;
  defender: Pose | null;
  secondary: Pose | null;
  king: Pose | null;
  projectile: { x: number; y: number; z: number; progress: number; scale: number; visible: boolean } | null;
  cameraPhase: 'action' | 'royal' | 'done';
  finished: boolean;
}

// ---------------------------------------------------------------------------
// Timing tables
// ---------------------------------------------------------------------------

const MOVE_DURATION: Record<PieceType, number> = {
  p: 0.55,
  n: 0.9,
  b: 0.78,
  r: 0.88,
  q: 0.72,
  k: 0.98,
};

const DEATH_DURATION: Record<PieceType, number> = {
  p: 0.5,
  n: 0.56,
  b: 0.52,
  r: 0.64,
  q: 0.68,
  k: 0.72,
};

const SETTLE_DURATION: Record<PieceType, number> = {
  p: 0.3,
  n: 0.36,
  b: 0.32,
  r: 0.4,
  q: 0.32,
  k: 0.36,
};

const FINISH_HOLD = 0.2;
const FADE_DURATION = 0.26;
/** Held breath at the moment the killing blow lands. */
const HIT_STOP = 0.07;
const DUEL_TAIL = 0.06;

/** Per-class fighting style for capture duels (all durations in seconds, distances in squares). */
interface DuelStyle {
  approach: number;
  stageDist: number;
  windup1: number;
  strike1: number;
  lunge1: number;
  rebound: number;
  counter: number;
  counterStep: number;
  parry: number;
  windup2: number;
  strike2: number;
  lunge2: number;
  hop1: number;
  hop2: number;
  victory: number;
}

const DUEL_STYLES: Record<PieceType, DuelStyle> = {
  // Infantry: quick shield-and-blade exchange, a short hop into the finisher.
  p: { approach: 0.55, stageDist: 0.64, windup1: 0.15, strike1: 0.14, lunge1: 0.2, rebound: 0.18, counter: 0.18, counterStep: 0.24, parry: 0.16, windup2: 0.2, strike2: 0.16, lunge2: 0.44, hop1: 0.05, hop2: 0.08, victory: 0.42 },
  // Mounted cavalry: long gallop, lance pass, rear and back off, then a full charge.
  n: { approach: 0.64, stageDist: 0.8, windup1: 0.16, strike1: 0.14, lunge1: 0.32, rebound: 0.24, counter: 0.18, counterStep: 0.24, parry: 0.14, windup2: 0.2, strike2: 0.16, lunge2: 0.52, hop1: 0.1, hop2: 0.18, victory: 0.4 },
  // Battle cleric: stays back, hurls a holy bolt, repels the counter with a ward, then smites.
  b: { approach: 0.4, stageDist: 0.35, windup1: 0.22, strike1: 0.14, lunge1: 0, rebound: 0.2, counter: 0.2, counterStep: 0.5, parry: 0.18, windup2: 0.24, strike2: 0.16, lunge2: 0, hop1: 0, hop2: 0.05, victory: 0.42 },
  // Siege guardian: slow overhead maul smashes, each one shaking the board.
  r: { approach: 0.52, stageDist: 0.72, windup1: 0.22, strike1: 0.15, lunge1: 0.16, rebound: 0.2, counter: 0.2, counterStep: 0.2, parry: 0.16, windup2: 0.24, strike2: 0.16, lunge2: 0.36, hop1: 0.03, hop2: 0.06, victory: 0.42 },
  // Royal commander: spinning blade dance, then a leaping cleave.
  q: { approach: 0.44, stageDist: 0.66, windup1: 0.14, strike1: 0.15, lunge1: 0.24, rebound: 0.16, counter: 0.18, counterStep: 0.24, parry: 0.14, windup2: 0.2, strike2: 0.17, lunge2: 0.46, hop1: 0.08, hop2: 0.18, victory: 0.42 },
  // Royal champion: shield bash, parry, then a leaping overhead cleave.
  k: { approach: 0.52, stageDist: 0.68, windup1: 0.18, strike1: 0.15, lunge1: 0.22, rebound: 0.18, counter: 0.18, counterStep: 0.22, parry: 0.14, windup2: 0.22, strike2: 0.17, lunge2: 0.42, hop1: 0.06, hop2: 0.13, victory: 0.44 },
};

/** The killing blow's spectacle, per attacking class. */
const FINISHER: Record<PieceType, { effects: [EffectKind, number][]; sounds: [SoundName, number][]; shake: number }> = {
  p: { effects: [['slash', 1.1], ['sparks', 1.0]], sounds: [['heavy', 0.85], ['clash', 0.6]], shake: 0.7 },
  n: { effects: [['slash', 1.2], ['shockwave', 0.8], ['sparks', 0.9]], sounds: [['heavy', 0.95], ['clash', 0.7]], shake: 0.8 },
  b: { effects: [['holy', 1.3], ['shockwave', 0.9]], sounds: [['holy', 1.0], ['heavy', 0.6]], shake: 0.65 },
  r: { effects: [['shockwave', 1.4], ['sparks', 1.0], ['dust', 1.1]], sounds: [['heavy', 1.0]], shake: 1.0 },
  q: { effects: [['slash', 1.3], ['sparks', 1.0], ['shockwave', 0.7]], sounds: [['clash', 1.0], ['heavy', 0.75]], shake: 0.8 },
  k: { effects: [['slash', 1.2], ['shockwave', 1.05], ['sparks', 0.9]], sounds: [['heavy', 1.0], ['clash', 0.6]], shake: 0.9 },
};

let sequenceCounter = 0;

// ---------------------------------------------------------------------------
// Small math helpers
// ---------------------------------------------------------------------------

function clamp(value: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, value));
}

function lerp(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}

function smoothstep(t: number): number {
  const c = clamp(t, 0, 1);
  return c * c * (3 - 2 * c);
}

function easeInOutCubic(t: number): number {
  const c = clamp(t, 0, 1);
  return c < 0.5 ? 4 * c * c * c : 1 - Math.pow(-2 * c + 2, 3) / 2;
}

function easeInOutQuad(t: number): number {
  const c = clamp(t, 0, 1);
  return c < 0.5 ? 2 * c * c : 1 - Math.pow(-2 * c + 2, 2) / 2;
}

function easeOutCubic(t: number): number {
  const c = clamp(t, 0, 1);
  return 1 - Math.pow(1 - c, 3);
}

function easeInQuad(t: number): number {
  const c = clamp(t, 0, 1);
  return c * c;
}

function blendAngle(from: number, to: number, t: number): number {
  let delta = (to - from) % (Math.PI * 2);
  if (delta > Math.PI) delta -= Math.PI * 2;
  if (delta < -Math.PI) delta += Math.PI * 2;
  return from + delta * clamp(t, 0, 1);
}

function pointTuple(point: BoardPoint): [number, number] {
  return [point.x, point.z];
}

function poseAt(point: BoardPoint, heading: number): Pose {
  return {
    x: point.x,
    y: 0,
    z: point.z,
    rotX: 0,
    rotY: heading,
    rotZ: 0,
    scale: 1,
    squash: 0,
    opacity: 1,
    visible: true,
  };
}

function opposite(color: PieceColor): PieceColor {
  return color === 'w' ? 'b' : 'w';
}

// ---------------------------------------------------------------------------
// Duel planning
// ---------------------------------------------------------------------------

/**
 * Lays out the beats of a capture duel:
 *   approach -> wind-up -> first blow (blocked) -> rebound -> [defender's counter, parried] -> deep wind-up -> finisher -> hit-stop -> death -> victory flourish -> settle.
 * `t` here is the sequence clock in seconds.
 */
function planDuel(
  move: MoveInfo,
  fromPos: BoardPoint,
  toPos: BoardPoint,
  defPos: BoardPoint,
  distance: number,
  isCheckmate: boolean,
): DuelPlan {
  const style = DUEL_STYLES[move.piece];
  const ranged = move.piece === 'b';
  const dx = defPos.x - fromPos.x;
  const dz = defPos.z - fromPos.z;
  const len = Math.hypot(dx, dz) || 1;
  const dir = { x: dx / len, z: dz / len };
  const stageDist = ranged
    ? Math.min(2.0, Math.max(0.35, distance * 0.34))
    : Math.min(style.stageDist, distance * 0.62);
  const stage = { x: defPos.x - dir.x * stageDist, z: defPos.z - dir.z * stageDist };
  const hasCounter = !isCheckmate;
  const counterStep = ranged
    ? Math.min(Math.max(0.25, stageDist - 0.28), 0.55)
    : Math.min(style.counterStep, Math.max(0.12, stageDist - 0.3));

  let t = style.approach;
  const approachEnd = t;
  const windup1End = t + style.windup1;
  const contact1 = windup1End + style.strike1;
  const reboundEnd = contact1 + style.rebound;
  // Without a counter exchange (capture mate) the finisher wind-up follows the rebound directly.
  t = reboundEnd;
  let counterStart = reboundEnd;
  let contact2 = reboundEnd;
  let parryEnd = reboundEnd;
  if (hasCounter) {
    counterStart = reboundEnd;
    contact2 = counterStart + style.counter;
    parryEnd = contact2 + style.parry;
    t = parryEnd;
  }
  const windup2End = t + style.windup2;
  const contact3 = windup2End + style.strike2;
  const victoryStart = contact3 + HIT_STOP;
  const victoryEnd = victoryStart + style.victory;

  const along = (gap: number): BoardPoint => ({ x: defPos.x - dir.x * gap, z: defPos.z - dir.z * gap });
  const attackerParry = { x: stage.x + dir.x * (ranged ? 0 : 0.2), z: stage.z + dir.z * (ranged ? 0 : 0.2) };
  const defenderCounter = along(counterStep);

  const sideSeed = Math.sin(defPos.x * 2.3 + defPos.z * 1.7);

  return {
    ranged,
    hasCounter,
    target: pointTuple(defPos),
    dir: [dir.x, dir.z],
    stage: pointTuple(stage),
    anchors: {
      // Melee clashes land on the defender's guard; the cleric's bolts strike the defender itself.
      contact1: pointTuple(ranged ? defPos : along(Math.min(0.26, stageDist * 0.42))),
      contact2: pointTuple({ x: (attackerParry.x + defenderCounter.x) / 2, z: (attackerParry.z + defenderCounter.z) / 2 }),
      contact3: pointTuple(ranged ? defPos : along(Math.min(0.2, stageDist * 0.3))),
      fallen: pointTuple(along(0.36)),
    },
    times: {
      approachEnd,
      windup1End,
      contact1,
      reboundEnd,
      counterStart,
      contact2,
      parryEnd,
      windup2End,
      contact3,
      victoryStart,
      victoryEnd,
    },
    lunge1: ranged ? 0 : style.lunge1,
    lunge2: ranged ? 0 : style.lunge2,
    counterStep,
    dodge: sideSeed >= 0 ? 1 : -1,
  };
}

export function buildSequence(move: MoveInfo, options: BuildSequenceOptions = {}): BattleSequence {
  const fromPos = squareToBoardPoint(move.from);
  const toPos = squareToBoardPoint(move.to);
  const distance = pointDistance(fromPos, toPos);
  const isCapture = move.isCapture;
  const isCheckmate = Boolean(options.checkmate || move.givesCheckmate);
  const kind: SequenceKind = isCheckmate ? 'checkmate' : isCapture ? 'capture' : 'move';
  const path: SequencePath = move.piece === 'n' ? 'knight' : move.piece === 'b' ? 'ranged' : 'line';
  const ranged = move.piece === 'b';

  const phases: SequencePhases = {
    approachStart: 0,
    approachEnd: 0,
    strikeStart: 0,
    impactAt: 0,
    deathStart: 0,
    deathEnd: 0,
    settleStart: 0,
    settleEnd: 0,
  };
  const cues: SequenceCue[] = [];

  let duration = 0;
  let cameraMode: 'none' | 'combat' = 'none';
  let cameraFocus: [number, number] = pointTuple(lerpPoint(fromPos, toPos, 0.55));
  let royalFocus: [number, number] | undefined;
  let duel: DuelPlan | undefined;

  if (!isCapture) {
    const factor = move.piece === 'n' ? 1 : clamp(0.94 + distance * 0.025, 0.94, 1.16);
    duration = MOVE_DURATION[move.piece] * factor;
    phases.approachEnd = duration;
    phases.strikeStart = duration;
    phases.impactAt = duration;
    phases.deathStart = duration;
    phases.deathEnd = duration;
    phases.settleStart = duration;
    phases.settleEnd = duration;

    cues.push({
      at: 0.02,
      sound: move.piece === 'n' ? 'horse' : move.isCastle ? 'castle' : 'move',
      position: pointTuple(fromPos),
    });
    if (move.piece === 'n') cues.push({ at: 0.28, effect: 'hoof', position: pointTuple(lerpPoint(fromPos, toPos, 0.35)) });
    if (move.piece === 'r' || move.piece === 'k') {
      cues.push({ at: 0.1, effect: 'dust', position: pointTuple(fromPos), intensity: 0.6 });
    }
    if (move.isPromotion) {
      cues.push({ at: Math.max(0.1, duration - 0.16), sound: 'promote', position: pointTuple(toPos) });
      cues.push({ at: Math.max(0.1, duration - 0.14), effect: 'promote', position: pointTuple(toPos) });
    }
    if (move.givesCheck && !isCheckmate) {
      cues.push({ at: Math.max(0.1, duration - 0.08), sound: 'check', position: pointTuple(toPos) });
      if (options.checkSquare) {
        cues.push({ at: Math.max(0.1, duration - 0.06), effect: 'check', position: pointTuple(squareToBoardPoint(options.checkSquare)) });
      }
    }
  } else {
    const piece = move.piece;
    const defenderType = move.captured ?? 'p';
    const defPos = squareToBoardPoint(move.capturedSquare ?? move.to);
    const plan = planDuel(move, fromPos, toPos, defPos, distance, isCheckmate);
    const T = plan.times;
    const deathStart = T.contact3 + HIT_STOP;
    const deathEnd = deathStart + DEATH_DURATION[defenderType];
    const settleEnd = T.victoryEnd + SETTLE_DURATION[piece];
    // Long enough for the loser to fall and fade, and for the winner to finish the flourish.
    duration = Math.max(deathEnd + FADE_DURATION + DUEL_TAIL, settleEnd + FINISH_HOLD);

    phases.approachEnd = T.approachEnd;
    phases.strikeStart = T.windup1End;
    phases.impactAt = T.contact3;
    phases.deathStart = deathStart;
    phases.deathEnd = deathEnd;
    phases.settleStart = T.victoryStart;
    phases.settleEnd = settleEnd;
    phases.windup1End = T.windup1End;
    phases.contact1 = T.contact1;
    phases.counterStart = T.counterStart;
    phases.contact2 = T.contact2;
    phases.windup2End = T.windup2End;
    phases.contact3 = T.contact3;
    phases.victoryEnd = T.victoryEnd;

    duel = plan;
    cameraMode = 'combat';
    // The duel ends on the defender's square, so the camera frames that square.
    cameraFocus = pointTuple(toPos);

    const stage = { x: plan.stage[0], z: plan.stage[1] };
    const a1 = plan.anchors.contact1;
    const a2 = plan.anchors.contact2;
    const a3 = plan.anchors.contact3;
    const fallen = plan.anchors.fallen;
    const stageTuple = plan.stage;

    // --- Approach -----------------------------------------------------------
    cues.push({ at: 0.02, sound: piece === 'n' ? 'horse' : 'move', position: pointTuple(fromPos) });
    if (piece === 'n') {
      for (const f of [0.22, 0.5, 0.78]) {
        cues.push({ at: T.approachEnd * f, effect: 'hoof', position: pointTuple(lerpPoint(fromPos, stage, f)), intensity: 0.9 });
      }
    }
    if (piece === 'r' || piece === 'k') {
      cues.push({ at: 0.1, effect: 'dust', position: pointTuple(fromPos), intensity: 0.6 });
    }

    // --- First exchange: the attacker's opening blow is blocked -------------
    if (piece === 'b') {
      cues.push({ at: T.windup1End, sound: 'holy', position: stageTuple, intensity: 0.55 });
      cues.push({ at: T.windup1End, effect: 'holy', position: stageTuple, intensity: 0.45 });
      cues.push({ at: T.contact1, effect: 'clash', position: a1, intensity: 0.8 });
      cues.push({ at: T.contact1, effect: 'sparks', position: a1, intensity: 0.8 });
      cues.push({ at: T.contact1, sound: 'clash', position: a1, intensity: 0.6 });
      cues.push({ at: T.contact1, shake: 0.25 });
    } else {
      cues.push({ at: Math.max(0.05, T.windup1End - 0.03), sound: 'swing', position: a1, intensity: 0.85 });
      cues.push({ at: T.contact1, effect: 'clash', position: a1, intensity: piece === 'r' ? 1.1 : 0.9 });
      if (piece === 'r') {
        cues.push({ at: T.contact1, effect: 'shockwave', position: a1, intensity: 0.85 });
        cues.push({ at: T.contact1, effect: 'dust', position: a1, intensity: 0.7 });
        cues.push({ at: T.contact1, sound: 'heavy', position: a1, intensity: 0.8 });
        cues.push({ at: T.contact1, sound: 'clash', position: a1, intensity: 0.5 });
        cues.push({ at: T.contact1, shake: 0.55 });
      } else if (piece === 'q' || piece === 'n' || piece === 'k') {
        cues.push({ at: T.contact1, effect: 'slash', position: a1, intensity: piece === 'q' ? 1.0 : 0.9 });
        cues.push({ at: T.contact1, effect: 'sparks', position: a1, intensity: 0.7 });
        cues.push({ at: T.contact1, sound: 'clash', position: a1, intensity: piece === 'k' ? 0.9 : 0.8 });
        cues.push({ at: T.contact1, shake: piece === 'n' ? 0.45 : 0.4 });
      } else {
        cues.push({ at: T.contact1, effect: 'sparks', position: a1, intensity: 0.75 });
        cues.push({ at: T.contact1, sound: 'clash', position: a1, intensity: 0.8 });
        cues.push({ at: T.contact1, shake: 0.32 });
      }
    }

    // --- The defender's counter-attack, turned aside ------------------------
    if (plan.hasCounter) {
      if (piece === 'b') {
        // The cleric's ward flares and hurls the charging defender back.
        cues.push({ at: T.contact2, effect: 'holy', position: a2, intensity: 0.55 });
        cues.push({ at: T.contact2, effect: 'clash', position: a2, intensity: 0.75 });
        cues.push({ at: T.contact2, sound: 'clash', position: a2, intensity: 0.7 });
        cues.push({ at: T.contact2, sound: 'holy', position: a2, intensity: 0.4 });
        cues.push({ at: T.contact2, shake: 0.3 });
      } else {
        cues.push({ at: T.counterStart + (T.contact2 - T.counterStart) * 0.45, sound: 'swing', position: a2, intensity: 0.6 });
        cues.push({ at: T.contact2, effect: 'clash', position: a2, intensity: 0.85 });
        cues.push({ at: T.contact2, effect: 'sparks', position: a2, intensity: 0.7 });
        cues.push({ at: T.contact2, sound: 'clash', position: a2, intensity: 0.85 });
        cues.push({ at: T.contact2, shake: 0.3 });
      }
    }

    // --- Finisher -------------------------------------------------------------
    if (piece === 'b') {
      cues.push({ at: T.windup2End, sound: 'holy', position: stageTuple, intensity: 0.75 });
      cues.push({ at: T.windup2End, effect: 'holy', position: stageTuple, intensity: 0.55 });
    } else {
      cues.push({ at: Math.max(0.05, T.windup2End - 0.04), sound: 'swing', position: a3, intensity: 0.95 });
    }
    const finisher = FINISHER[piece];
    for (const [effect, intensity] of finisher.effects) {
      cues.push({ at: T.contact3, effect, position: a3, intensity });
    }
    for (const [sound, intensity] of finisher.sounds) {
      cues.push({ at: T.contact3, sound, position: a3, intensity });
    }
    cues.push({ at: T.contact3, shake: finisher.shake });
    if (piece !== 'r' && piece !== 'b') {
      cues.push({ at: T.contact3 + 0.06, effect: 'dust', position: fallen, intensity: 0.7 });
    }

    // --- Death, the body hitting the ground, and the winner's flourish ------
    cues.push({ at: deathStart + 0.04, sound: 'death', position: pointTuple(defPos) });
    cues.push({ at: deathStart + (deathEnd - deathStart) * 0.68, effect: 'dust', position: fallen, intensity: 0.9 });
    if (piece === 'q' || piece === 'k' || piece === 'n') {
      cues.push({ at: T.victoryStart + 0.05, sound: 'swing', position: pointTuple(toPos), intensity: 0.45 });
    }
    if (piece === 'r' || piece === 'k') {
      cues.push({ at: T.victoryStart + 0.1, effect: 'dust', position: pointTuple(toPos), intensity: 0.6 });
    }

    if (move.givesCheck && !isCheckmate) {
      cues.push({ at: Math.max(T.contact3 + 0.12, duration - 0.08), sound: 'check', position: pointTuple(toPos) });
      if (options.checkSquare) {
        cues.push({
          at: Math.max(T.contact3 + 0.1, duration - 0.06),
          effect: 'check',
          position: pointTuple(squareToBoardPoint(options.checkSquare)),
        });
      }
    }
  }

  const secondary = move.isCastle && move.rookFrom && move.rookTo
    ? { piece: 'r' as const, color: move.color, from: move.rookFrom, to: move.rookTo }
    : undefined;

  const defender = isCapture && move.captured
    ? {
        piece: move.captured,
        color: opposite(move.color),
        square: move.capturedSquare ?? move.to,
        pos: pointTuple(squareToBoardPoint(move.capturedSquare ?? move.to)),
      }
    : undefined;

  let checkmate:
    | { loser: PieceColor; winner: PieceColor; kingSquare: string; kingPos: [number, number] }
    | undefined;

  if (isCheckmate) {
    const loser = opposite(move.color);
    const winner = move.color;
    const kingSquare = options.checkmateKingSquare ?? (loser === 'w' ? 'e1' : 'e8');
    const kingPos = squareToBoardPoint(kingSquare);
    // The royal defeat beat: a held breath, the king staggers, then falls and the scene rests.
    const actionEnd = duration;
    const royalStart = actionEnd + 0.3;
    const royalFallAt = royalStart + 0.5;
    const royalEnd = royalFallAt + 0.9;
    duration = clamp(royalEnd + 0.5, 3.1, 4.95);
    phases.royalStart = royalStart;
    phases.royalFallAt = royalFallAt;
    phases.royalEnd = royalEnd;
    phases.settleEnd = Math.min(phases.settleEnd, duration);

    checkmate = { loser, winner, kingSquare, kingPos: pointTuple(kingPos) };
    cameraMode = 'combat';
    if (!isCapture) cameraFocus = pointTuple(kingPos);
    royalFocus = pointTuple(kingPos);

    cues.push({ at: royalStart, sound: 'check', position: pointTuple(kingPos) });
    cues.push({ at: royalFallAt, effect: 'royal', position: pointTuple(kingPos), intensity: 1 });
    cues.push({ at: royalFallAt, sound: 'defeat', position: pointTuple(kingPos) });
    cues.push({ at: royalFallAt + 0.3, sound: 'heavy', position: pointTuple(kingPos), intensity: 0.8 });
    cues.push({ at: Math.max(royalStart + 0.2, royalEnd - 0.1), sound: 'victory', position: pointTuple(kingPos) });
  }

  sequenceCounter += 1;
  return {
    id: `wok-seq-${sequenceCounter}`,
    kind,
    move,
    path,
    ranged,
    attacker: {
      piece: move.piece,
      color: move.color,
      from: move.from,
      to: move.to,
      fromPos: pointTuple(fromPos),
      toPos: pointTuple(toPos),
    },
    defender,
    secondary,
    checkmate,
    duel,
    duration,
    phases,
    camera: {
      mode: cameraMode,
      focus: cameraFocus,
      royalFocus,
    },
    cues: cues.sort((a, b) => a.at - b.at),
  };
}

// ---------------------------------------------------------------------------
// Quiet moves
// ---------------------------------------------------------------------------

function idlePose(point: BoardPoint, heading: number, t: number, phaseOffset = 0): Pose {
  const pose = poseAt(point, heading);
  pose.y = 0.012 * Math.sin(t * 2.4 + phaseOffset);
  return pose;
}

function evaluateQuietAttacker(seq: BattleSequence, t: number): Pose {
  const { move, phases } = seq;
  const from = { x: seq.attacker.fromPos[0], z: seq.attacker.fromPos[1] };
  const to = { x: seq.attacker.toPos[0], z: seq.attacker.toPos[1] };
  const end = phases.approachEnd;
  const p = clamp(t / end, 0, 1);
  const base = baseHeading(seq.attacker.color);

  if (p >= 1) {
    const pose = poseAt(to, base);
    if (seq.kind === 'checkmate') {
      // A victorious stance while the enemy king falls.
      pose.y = 0.018 * (0.5 + 0.5 * Math.sin(t * 2.6));
      pose.rotX = -0.035;
    }
    return pose;
  }

  if (seq.path === 'knight') {
    const points = knightPath(from, to);
    const eased = easeInOutQuad(p);
    const sample = samplePolyline(points, eased);
    const pose = poseAt(sample.point, sample.heading);
    pose.y = 0.03 + 0.48 * Math.sin(Math.PI * p);
    pose.rotX = 0.11 * Math.sin(Math.PI * p);
    pose.rotZ = 0.04 * Math.sin(Math.PI * 2 * p);
    return pose;
  }

  const eased = easeInOutCubic(p);
  const point = lerpPoint(from, to, eased);
  const pose = poseAt(point, headingToward(from, to));
  const heavy = move.piece === 'r' || move.piece === 'k';
  pose.y = 0.018 * Math.sin(Math.PI * p) + (heavy ? 0.028 * Math.abs(Math.sin(p * Math.PI * 4)) : 0);
  pose.rotX = 0.055 * Math.sin(Math.PI * p);
  pose.rotZ = (heavy ? 0.035 : 0.018) * Math.sin(p * Math.PI * 4);
  if (move.piece === 'q') pose.rotZ += 0.035 * Math.sin(Math.PI * 2 * p);
  return pose;
}

// ---------------------------------------------------------------------------
// Capture duels
// ---------------------------------------------------------------------------

/** Full-body spins performed during a blow (multiples of 2*PI so the heading lands back on the defender). */
function strikeSpin(piece: PieceType, strike: 1 | 2, s: number): number {
  const full = Math.PI * 2 * easeInOutCubic(s);
  if (piece === 'q') return full;
  if (piece === 'k' && strike === 2) return full;
  return 0;
}

function victorySpin(piece: PieceType, s: number): number {
  const full = Math.PI * 2 * easeInOutCubic(s);
  if (piece === 'q') return full;
  return 0;
}

function evaluateDuelAttacker(seq: BattleSequence, t: number): Pose {
  const plan = seq.duel!;
  const { phases } = seq;
  const T = plan.times;
  const piece = seq.attacker.piece;
  const style = DUEL_STYLES[piece];
  const from = { x: seq.attacker.fromPos[0], z: seq.attacker.fromPos[1] };
  const to = { x: seq.attacker.toPos[0], z: seq.attacker.toPos[1] };
  const target = { x: plan.target[0], z: plan.target[1] };
  const dir = { x: plan.dir[0], z: plan.dir[1] };
  const side = { x: -dir.z, z: dir.x };
  const stage = { x: plan.stage[0], z: plan.stage[1] };
  const facingDef = headingToward(stage, target);
  const base = baseHeading(seq.attacker.color);
  const ranged = plan.ranged;
  const dodge = plan.dodge;

  /** Point at `push` squares along the attack line from the stage, offset laterally. */
  const place = (push: number, lateral = 0): BoardPoint => ({
    x: stage.x + dir.x * push + side.x * lateral,
    z: stage.z + dir.z * push + side.z * lateral,
  });
  const standAt = (push: number, lateral: number, heading: number): Pose => poseAt(place(push, lateral), heading);

  // --- Approach: close the distance to the staging point --------------------
  if (t <= T.approachEnd) {
    const p = clamp(t / Math.max(0.0001, T.approachEnd), 0, 1);
    if (seq.path === 'knight') {
      const full = knightPath(from, target);
      const corner = full.length > 2 ? full[1] : null;
      const points = corner ? [from, corner, stage] : [from, stage];
      const sample = samplePolyline(points, easeInOutQuad(p));
      const heading = p > 0.8 ? blendAngle(sample.heading, facingDef, (p - 0.8) / 0.2) : sample.heading;
      const pose = poseAt(sample.point, heading);
      pose.y = 0.04 + 0.4 * Math.sin(Math.PI * p) + 0.06 * Math.abs(Math.sin(p * Math.PI * 4));
      pose.rotX = 0.06 + 0.08 * Math.sin(Math.PI * p);
      pose.rotZ = 0.04 * Math.sin(p * Math.PI * 4);
      pose.squash = -0.04 * Math.sin(Math.PI * p);
      return pose;
    }
    const point = lerpPoint(from, stage, ranged ? easeInOutCubic(p) : easeInOutQuad(p));
    const travel = headingToward(from, stage);
    const heading = p > 0.82 ? blendAngle(travel, facingDef, (p - 0.82) / 0.18) : travel;
    const pose = poseAt(point, heading);
    if (ranged) {
      // The cleric glides in, staff already rising.
      pose.y = 0.045 * Math.sin(Math.PI * p);
      pose.rotX = 0.02 + 0.05 * Math.sin(Math.PI * p);
      pose.rotZ = 0.04 * Math.sin(p * Math.PI * 2);
      pose.scale = 1 + 0.02 * Math.sin(Math.PI * p);
      return pose;
    }
    const heavy = piece === 'r' || piece === 'k';
    const steps = heavy ? 3 : 4;
    const stride = Math.sin(p * Math.PI * steps);
    // A charging run cycle: forward lean, footfall bob and shoulder roll.
    pose.y = (heavy ? 0.045 : 0.035) * Math.abs(stride);
    pose.rotX = 0.12 + 0.035 * Math.sin(p * Math.PI * steps * 2);
    pose.rotZ = (heavy ? 0.06 : 0.035) * stride;
    pose.squash = 0.03 * Math.abs(stride) * Math.sin(Math.PI * p);
    if (piece === 'q') pose.rotZ += 0.05 * Math.sin(p * Math.PI * 2);
    return pose;
  }

  // --- Wind-up 1: coil back ---------------------------------------------------
  if (t <= T.windup1End) {
    const s = clamp((t - T.approachEnd) / Math.max(0.0001, T.windup1End - T.approachEnd), 0, 1);
    const e = easeOutCubic(s);
    const pose = standAt(lerp(0, -0.14, e), 0, facingDef);
    pose.rotX = lerp(0.12, -0.22, e);
    pose.rotZ = lerp(0, ranged ? 0.14 : 0.36, e);
    pose.y = (piece === 'n' ? 0.1 : 0.035) * e;
    pose.squash = lerp(0, -0.035, e);
    pose.scale = 1 + (ranged ? 0.04 * e : 0);
    return pose;
  }

  // --- Strike 1: lunge in; the defender's guard turns the blow aside ----------
  if (t <= T.contact1) {
    const s = clamp((t - T.windup1End) / Math.max(0.0001, T.contact1 - T.windup1End), 0, 1);
    const lunge = easeInQuad(s);
    const swing = easeInOutQuad(s);
    const pose = standAt(lerp(-0.14, plan.lunge1, lunge), 0, facingDef + strikeSpin(piece, 1, s));
    pose.rotX = lerp(-0.22, ranged ? 0.04 : 0.34, swing);
    pose.rotZ = lerp(ranged ? 0.14 : 0.36, ranged ? -0.12 : -0.42, swing);
    pose.y = style.hop1 * Math.sin(Math.PI * s) + (piece === 'n' ? 0.1 : 0.035) * (1 - s);
    pose.squash = lerp(-0.035, 0.04, s);
    pose.scale = 1 + (ranged ? 0.04 * (1 - s) : 0);
    return pose;
  }

  // --- Rebound: rocked back by the parry, then re-guards ----------------------
  if (t <= T.reboundEnd) {
    const s = clamp((t - T.contact1) / Math.max(0.0001, T.reboundEnd - T.contact1), 0, 1);
    const e = easeOutCubic(s);
    const pose = standAt(lerp(plan.lunge1, 0.1, e), 0, facingDef);
    pose.rotX = s < 0.45
      ? lerp(ranged ? 0.04 : 0.34, -0.14, easeOutCubic(s / 0.45))
      : lerp(-0.14, -0.06, easeInOutQuad((s - 0.45) / 0.55));
    pose.rotZ = lerp(ranged ? -0.12 : -0.42, 0.12, e);
    pose.y = 0.035 * Math.sin(Math.PI * s);
    pose.squash = lerp(0.04, 0, e);
    return pose;
  }

  // --- Counter: the defender strikes back; the attacker slips it and parries --
  if (plan.hasCounter && t <= T.contact2) {
    const s = clamp((t - T.counterStart) / Math.max(0.0001, T.contact2 - T.counterStart), 0, 1);
    const e = easeOutCubic(s);
    if (ranged) {
      // The cleric lifts the staff and a ward flares out to repel the charge.
      const pose = standAt(0, 0, facingDef);
      pose.rotX = lerp(-0.06, -0.18, e);
      pose.rotZ = 0.2 * Math.sin(Math.PI * s);
      pose.y = 0.04 * Math.sin(Math.PI * s);
      pose.scale = 1 + 0.07 * Math.sin(Math.PI * s);
      pose.squash = -0.03 * Math.sin(Math.PI * s);
      return pose;
    }
    // Sidestep off the line of the counter while sweeping the blade across.
    const pose = standAt(lerp(0.1, 0.22, easeInOutQuad(s)), dodge * 0.2 * e, facingDef);
    pose.rotX = lerp(-0.06, -0.16, e);
    pose.rotZ = lerp(0.12, -0.5, e);
    pose.y = 0.05 * Math.sin(Math.PI * s);
    pose.squash = -0.02 * Math.sin(Math.PI * s);
    return pose;
  }

  // --- Parry recovery: reset the guard and step back onto the line ------------
  if (plan.hasCounter && t <= T.parryEnd) {
    const s = clamp((t - T.contact2) / Math.max(0.0001, T.parryEnd - T.contact2), 0, 1);
    const e = easeOutCubic(s);
    const pose = standAt(lerp(0.22, 0, e), dodge * 0.2 * (1 - e), facingDef);
    pose.rotX = lerp(ranged ? -0.18 : -0.16, 0.04, e);
    pose.rotZ = lerp(ranged ? 0 : -0.5, 0, e);
    pose.y = 0.03 * Math.sin(Math.PI * s);
    pose.scale = 1 + (ranged ? 0.07 * (1 - e) : 0);
    return pose;
  }

  // --- Wind-up 2: deep coil for the killing blow ------------------------------
  if (t <= T.windup2End) {
    const s = clamp((t - T.parryEnd) / Math.max(0.0001, T.windup2End - T.parryEnd), 0, 1);
    const e = easeOutCubic(s);
    const pose = standAt(lerp(0, -0.2, e), 0, facingDef);
    pose.rotX = lerp(0.04, ranged ? -0.26 : -0.34, e);
    pose.rotZ = lerp(0, ranged ? 0.2 : 0.48, e);
    pose.y = (piece === 'n' ? 0.15 : piece === 'b' ? 0.05 : 0.06) * e;
    pose.squash = lerp(0, -0.06, e);
    pose.scale = 1 + (ranged ? 0.05 * e : 0);
    return pose;
  }

  // --- Finisher: leap in and deliver the killing blow -------------------------
  if (t <= T.contact3) {
    const s = clamp((t - T.windup2End) / Math.max(0.0001, T.contact3 - T.windup2End), 0, 1);
    const lunge = easeInQuad(s);
    const swing = easeInOutQuad(s);
    const pose = standAt(lerp(-0.2, plan.lunge2, lunge), 0, facingDef + strikeSpin(piece, 2, s));
    pose.rotX = lerp(ranged ? -0.26 : -0.34, ranged ? 0.1 : 0.48, swing);
    pose.rotZ = lerp(ranged ? 0.2 : 0.48, ranged ? -0.3 : -0.5, swing);
    pose.y = style.hop2 * Math.sin(Math.PI * s) + (piece === 'n' ? 0.15 : 0.06) * (1 - s);
    pose.squash = lerp(-0.06, 0.05, s);
    pose.scale = 1 + (ranged ? 0.05 * (1 - s) : 0);
    return pose;
  }

  // --- Hit-stop: a held breath at the moment of impact ------------------------
  if (t <= phases.deathStart) {
    const k = clamp((t - T.contact3) / Math.max(0.0001, phases.deathStart - T.contact3), 0, 1);
    const pose = standAt(plan.lunge2, 0, facingDef);
    pose.rotX = 0.48 + 0.015 * Math.sin(k * Math.PI * 6);
    pose.rotZ = -0.5;
    pose.squash = 0.05;
    return pose;
  }

  // --- Victory: follow through onto the square and flourish -------------------
  if (t <= T.victoryEnd) {
    const s = clamp((t - T.victoryStart) / Math.max(0.0001, T.victoryEnd - T.victoryStart), 0, 1);
    const e = easeOutCubic(s);
    const point = lerpPoint(place(plan.lunge2, 0), to, e);
    const flourish = Math.sin(Math.PI * s);
    const pose = poseAt(point, facingDef + victorySpin(piece, s));
    pose.rotX = (ranged ? 0.1 : 0.48) * (1 - e) + (piece === 'n' ? -0.3 : piece === 'k' ? -0.24 : -0.16) * flourish;
    pose.rotZ = (ranged ? -0.3 : -0.5) * (1 - e) + (ranged ? 0 : 0.3) * Math.sin(s * Math.PI * 2) * flourish;
    pose.y = (style.hop2 * 0.6 + 0.05 + (piece === 'n' ? 0.12 : 0)) * flourish;
    pose.squash = 0.05 * (1 - s) - 0.04 * flourish;
    pose.scale = 1 + 0.07 * flourish;
    return pose;
  }

  // --- Settle: come to rest on the square, facing the enemy side ---------------
  if (t <= phases.settleEnd) {
    const s = clamp((t - T.victoryEnd) / Math.max(0.0001, phases.settleEnd - T.victoryEnd), 0, 1);
    return poseAt(to, blendAngle(facingDef, base, smoothstep(s)));
  }

  const rest = poseAt(to, base);
  if (seq.kind === 'checkmate') {
    // A victorious stance while the enemy king falls.
    rest.y = 0.018 * (0.5 + 0.5 * Math.sin(t * 2.6));
    rest.rotX = -0.035;
  }
  return rest;
}

function evaluateDuelDefender(seq: BattleSequence, t: number): Pose | null {
  const plan = seq.duel;
  if (!seq.defender || !plan) return null;
  const { phases } = seq;
  const T = plan.times;
  const defPos = { x: seq.defender.pos[0], z: seq.defender.pos[1] };
  const from = { x: seq.attacker.fromPos[0], z: seq.attacker.fromPos[1] };
  const dir = { x: plan.dir[0], z: plan.dir[1] };
  const facing = headingToward(defPos, from);
  const sideSeed = Math.sin(defPos.x * 2.3 + defPos.z * 1.7);
  const sideTilt = (0.14 + Math.abs(sideSeed) * 0.2) * (sideSeed >= 0 ? 1 : -1);

  /** `back` > 0 pushes the defender away from the attacker; negative steps toward them. */
  const at = (back: number): BoardPoint => ({ x: defPos.x - dir.x * back, z: defPos.z - dir.z * back });
  const pose = (back: number): Pose => poseAt(at(back), facing);

  // --- Standing guard while the attacker closes in -----------------------------
  if (t <= T.approachEnd) {
    const ready = smoothstep(clamp((t - T.approachEnd * 0.5) / Math.max(0.0001, T.approachEnd * 0.5), 0, 1));
    const p = pose(0);
    p.y = 0.012 * Math.sin(t * 2.4 + defPos.x + defPos.z);
    p.rotX = 0.07 * ready;
    p.rotZ = 0.03 * Math.sin(t * 1.7 + defPos.x) * (1 - ready);
    p.squash = 0.035 * ready;
    return p;
  }

  // --- Brace behind the guard ----------------------------------------------------
  if (t <= T.windup1End) {
    const s = clamp((t - T.approachEnd) / Math.max(0.0001, T.windup1End - T.approachEnd), 0, 1);
    const e = easeOutCubic(s);
    const p = pose(0);
    p.rotX = lerp(0.07, -0.08, e);
    p.rotZ = lerp(0, 0.06, e);
    p.squash = lerp(0.035, 0.055, e);
    return p;
  }

  // --- The first blow comes in: hold the block ----------------------------------
  if (t <= T.contact1) {
    const s = clamp((t - T.windup1End) / Math.max(0.0001, T.contact1 - T.windup1End), 0, 1);
    const e = easeInQuad(s);
    const p = pose(0);
    p.rotX = lerp(-0.08, -0.02, e);
    p.rotZ = 0.06 * (1 - e);
    p.squash = lerp(0.055, 0.02, e);
    return p;
  }

  // --- Block impact: knocked back, then re-guards --------------------------------
  if (t <= T.reboundEnd) {
    const s = clamp((t - T.contact1) / Math.max(0.0001, T.reboundEnd - T.contact1), 0, 1);
    const k = easeOutCubic(clamp(s * 2.4, 0, 1));
    const rec = smoothstep(clamp((s - 0.5) / 0.5, 0, 1));
    const p = pose(0.14 * k * (1 - rec));
    p.rotX = lerp(-0.02, -0.36, k) * (1 - rec) + 0.04 * rec;
    p.rotZ = 0.12 * Math.sin(s * Math.PI * 3) * (1 - s);
    p.y = 0.04 * Math.sin(Math.PI * clamp(s * 1.6, 0, 1)) * (1 - rec);
    p.squash = 0.02 * (1 - s);
    return p;
  }

  // --- Counter-attack: step in and swing ----------------------------------------
  if (plan.hasCounter && t <= T.contact2) {
    const s = clamp((t - T.counterStart) / Math.max(0.0001, T.contact2 - T.counterStart), 0, 1);
    const w = clamp(s / 0.32, 0, 1);
    const st = clamp((s - 0.32) / 0.68, 0, 1);
    const p = pose(-plan.counterStep * easeInOutQuad(s));
    p.rotZ = s < 0.32 ? lerp(0, 0.36, easeOutCubic(w)) : lerp(0.36, -0.44, easeInQuad(st));
    p.rotX = s < 0.32 ? lerp(0.04, -0.12, easeOutCubic(w)) : lerp(-0.12, 0.32, easeInQuad(st));
    p.y = 0.055 * Math.sin(Math.PI * st);
    p.squash = 0.03 * Math.sin(Math.PI * st);
    return p;
  }

  // --- Parried: thrown back onto the square -------------------------------------
  if (plan.hasCounter && t <= T.parryEnd) {
    const s = clamp((t - T.contact2) / Math.max(0.0001, T.parryEnd - T.contact2), 0, 1);
    const k = easeOutCubic(clamp(s * 1.6, 0, 1));
    const rec = smoothstep(clamp((s - 0.4) / 0.6, 0, 1));
    const p = pose(-plan.counterStep * (1 - easeOutCubic(s)));
    p.rotX = lerp(0.32, -0.22, k) * (1 - rec);
    p.rotZ = lerp(-0.44, 0.14, k) * (1 - rec);
    p.y = 0.04 * Math.sin(Math.PI * s);
    return p;
  }

  // --- Brace for the finisher ----------------------------------------------------
  if (t <= T.windup2End) {
    const s = clamp((t - T.parryEnd) / Math.max(0.0001, T.windup2End - T.parryEnd), 0, 1);
    const e = easeOutCubic(s);
    const p = pose(0);
    p.rotX = -0.08 * e;
    p.rotZ = 0.08 * Math.sin(s * Math.PI * 2) * (1 - 0.5 * s);
    p.y = 0.02 * Math.sin(Math.PI * s);
    p.squash = 0.055 * e;
    return p;
  }

  // --- The finisher comes in: flinch back ----------------------------------------
  if (t <= T.contact3) {
    const s = clamp((t - T.windup2End) / Math.max(0.0001, T.contact3 - T.windup2End), 0, 1);
    const e = easeInQuad(s);
    const p = pose(0.07 * e);
    p.rotX = lerp(-0.08, 0.02, e);
    p.squash = lerp(0.055, 0.03, e);
    return p;
  }

  // --- Hit-stop: the killing blow connects ---------------------------------------
  if (t <= phases.deathStart) {
    const k = clamp((t - T.contact3) / Math.max(0.0001, phases.deathStart - T.contact3), 0, 1);
    const e = easeOutCubic(clamp(k * 2.6, 0, 1));
    const p = pose(lerp(0.07, 0.16, e));
    p.rotX = lerp(0.02, -0.44, e);
    p.rotZ = 0.14 * e;
    p.y = 0.07 * Math.sin(Math.PI * clamp(k * 1.5, 0, 1));
    p.squash = 0.03 * (1 - k);
    return p;
  }

  // --- Death: stagger, then topple backwards -------------------------------------
  if (t <= phases.deathEnd) {
    const s = clamp((t - phases.deathStart) / Math.max(0.0001, phases.deathEnd - phases.deathStart), 0, 1);
    const stagger = 0.3;
    if (s < stagger) {
      const k = s / stagger;
      const p = pose(0.16 + 0.1 * easeOutCubic(k));
      p.rotX = lerp(-0.44, -0.28, k) + 0.08 * Math.sin(k * Math.PI * 2);
      p.rotZ = 0.14 + 0.24 * Math.sin(k * Math.PI * 2) * (1 - 0.3 * k);
      p.y = 0.05 * Math.sin(Math.PI * k);
      return p;
    }
    const k = (s - stagger) / (1 - stagger);
    const fall = easeInQuad(k);
    const p = pose(0.26 + 0.1 * k);
    p.rotX = -0.28 - (Math.PI / 2 - 0.28) * fall;
    p.rotZ = lerp(0.14, sideTilt, smoothstep(k));
    p.y = 0.05 * Math.sin(Math.PI * k) + 0.035 * k;
    return p;
  }

  // --- Fallen: lie still, then fade away -----------------------------------------
  const fade = clamp((t - phases.deathEnd) / FADE_DURATION, 0, 1);
  const p = pose(0.36);
  p.rotX = -Math.PI / 2;
  p.rotZ = sideTilt;
  p.y = 0.035;
  p.opacity = 1 - fade;
  p.visible = fade < 1;
  return p;
}

function evaluateAttacker(seq: BattleSequence, t: number): Pose {
  if (seq.duel) return evaluateDuelAttacker(seq, t);
  return evaluateQuietAttacker(seq, t);
}

function evaluateDefender(seq: BattleSequence, t: number): Pose | null {
  if (!seq.defender) return null;
  if (seq.duel) return evaluateDuelDefender(seq, t);
  return null;
}

function evaluateSecondary(seq: BattleSequence, t: number): Pose | null {
  if (!seq.secondary) return null;
  const from = squareToBoardPoint(seq.secondary.from);
  const to = squareToBoardPoint(seq.secondary.to);
  const p = easeInOutCubic(clamp(t / Math.max(0.0001, seq.phases.approachEnd), 0, 1));
  const point = lerpPoint(from, to, p);
  const pose = poseAt(point, baseHeading(seq.secondary.color));
  pose.y = 0.018 * Math.sin(Math.PI * p);
  pose.rotZ = 0.02 * Math.sin(Math.PI * p);
  return pose;
}

function evaluateKing(seq: BattleSequence, t: number): Pose | null {
  if (!seq.checkmate) return null;
  const kingPos = { x: seq.checkmate.kingPos[0], z: seq.checkmate.kingPos[1] };
  const heading = baseHeading(seq.checkmate.loser);
  const royalStart = seq.phases.royalStart ?? 0;
  const royalFallAt = seq.phases.royalFallAt ?? royalStart + 0.55;
  const royalEnd = seq.phases.royalEnd ?? royalFallAt + 0.95;

  if (t < royalStart) return idlePose(kingPos, heading, t, 1.3);

  if (t < royalFallAt) {
    const s = clamp((t - royalStart) / Math.max(0.0001, royalFallAt - royalStart), 0, 1);
    const pose = poseAt(kingPos, heading);
    pose.rotX = -0.1 * Math.sin(s * Math.PI * 2) - 0.04 * s;
    pose.rotZ = 0.13 * Math.sin(s * Math.PI * 3);
    pose.y = 0.02 * Math.sin(Math.PI * s);
    return pose;
  }

  if (t <= royalEnd) {
    const s = clamp((t - royalFallAt) / Math.max(0.0001, royalEnd - royalFallAt), 0, 1);
    const fall = easeInQuad(s);
    const pose = poseAt(kingPos, heading);
    pose.rotX = -0.04 - (Math.PI / 2 - 0.04) * fall;
    pose.rotZ = 0.15 * smoothstep(s);
    pose.y = 0.05 * Math.sin(Math.PI * s) + 0.02 * s;
    return pose;
  }

  const pose = poseAt(kingPos, heading);
  pose.rotX = -Math.PI / 2;
  pose.rotZ = 0.15;
  pose.y = 0.02;
  return pose;
}

function evaluateProjectile(seq: BattleSequence, t: number): SequenceFrame['projectile'] {
  const plan = seq.duel;
  if (!plan || !plan.ranged || !seq.defender) return null;
  const T = plan.times;
  const stage = { x: plan.stage[0], z: plan.stage[1] };
  const dir = { x: plan.dir[0], z: plan.dir[1] };
  const target = { x: seq.defender.pos[0], z: seq.defender.pos[1] };
  const origin = { x: stage.x + dir.x * 0.3, z: stage.z + dir.z * 0.3 };
  // Two bolts: a probing shot the defender blocks, then the smiting one.
  const windows = [
    { start: T.windup1End, end: T.contact1, arc: 0.26, scale: 0.8, y0: 1.02, y1: 0.78 },
    { start: T.windup2End, end: T.contact3, arc: 0.4, scale: 1.6, y0: 1.06, y1: 0.7 },
  ];
  for (const w of windows) {
    if (t >= w.start && t <= w.end) {
      const p = clamp((t - w.start) / Math.max(0.0001, w.end - w.start), 0, 1);
      const eased = smoothstep(p);
      return {
        x: lerp(origin.x, target.x, eased),
        y: lerp(w.y0, w.y1, eased) + w.arc * Math.sin(Math.PI * p),
        z: lerp(origin.z, target.z, eased),
        progress: p,
        scale: w.scale,
        visible: true,
      };
    }
  }
  return { x: 0, y: 0, z: 0, progress: 0, scale: 1, visible: false };
}

/** Pure evaluation of every animated unit at time t (seconds from sequence start). */
export function evaluateSequence(seq: BattleSequence, time: number): SequenceFrame {
  const t = Math.max(0, time);
  const attacker = evaluateAttacker(seq, t);
  const defender = evaluateDefender(seq, t);
  const secondary = evaluateSecondary(seq, t);
  const king = evaluateKing(seq, t);
  const projectile = evaluateProjectile(seq, t);

  let cameraPhase: SequenceFrame['cameraPhase'] = 'action';
  if (seq.kind === 'checkmate' && seq.phases.royalStart !== undefined && t >= seq.phases.royalStart) {
    cameraPhase = 'royal';
  }
  if (t >= seq.duration) cameraPhase = 'done';

  return {
    attacker,
    defender,
    secondary,
    king,
    projectile,
    cameraPhase,
    finished: t >= seq.duration,
  };
}

/** Where the killing blow lands (used by tests and tooling). */
export function getStrikePosition(seq: BattleSequence): [number, number] {
  if (seq.duel) return seq.duel.anchors.contact3;
  const from = { x: seq.attacker.fromPos[0], z: seq.attacker.fromPos[1] };
  const to = { x: seq.attacker.toPos[0], z: seq.attacker.toPos[1] };
  const distance = pointDistance(from, to) || 1;
  const dirX = (to.x - from.x) / distance;
  const dirZ = (to.z - from.z) / distance;
  return [to.x - dirX * 0.3, to.z - dirZ * 0.3];
}
