import type { BattleSequence } from './sequence.ts';
import type { PieceType } from './types.ts';

/**
 * Beat → skeletal-clip mapping for the Tripo3D rigged pieces.
 *
 * Every piece model exports a small library of real motion-capture-style clips
 * (idle, run, slash / cast_a_spell, box_01, hit_to_body_01, fall,
 * victory_celebration; the mounted knight exports a quadruped walk cycle).
 * This module is the pure, renderer-free half of the animation layer: given the
 * battle timeline (`SequenceFrame`'s companion clock) it says which clip a
 * fighter is playing and where inside that clip the playhead must be, so that
 * the clip's own key poses (raised weapon, impact, ground contact …) land on
 * the same instants as the duels' clashes, death beat and victory beat.
 *
 * `src/scene/pieceAnimator.ts` is the other half: it pushes the returned
 * `AnimState` into a THREE.AnimationMixer with a short cross-fade.
 */

export type AnimRole = 'idle' | 'run' | 'walk' | 'attack' | 'guard' | 'hit' | 'fall' | 'victory';

export interface AnimState {
  role: AnimRole;
  /** Playhead inside the target clip, in seconds of clip time. Loops are wrapped by the animator, scrubbed clips are clamped. */
  time: number;
  /** True for cycles that keep running (run, walk, idle, the defender's ready guard). */
  loop: boolean;
  /** Seconds since this role began; the animator cross-fades over this. */
  since: number;
}

/**
 * Key poses measured inside the exported clips (seconds from clip start), from
 * per-bone world-space probes of the GLBs in public/assets/models/animated/.
 */
export const CLIP_WINDOWS = {
  /** slash.001: rest → coil → weapon raised over the head (1.72) → downswing impact (2.20) → crouched follow-through. */
  slash: { coil: 1.4, raised: 1.72, impact: 2.2, follow: 2.55 },
  /** cast_a_spell.001: rest → gather → arm drawn out (1.90) → thrust/release (2.65) → recover. */
  cast: { coil: 1.0, gather: 1.9, release: 2.65, follow: 3.0 },
  /** box_01.001: ready stance (0) → brace (0.25) → shield step (0.45) → set guard. */
  guard: { ready: 0, brace: 0.25, step: 0.45, set: 0.75 },
  /** hit_to_body_01.001: guard → first touch (0.15) → full recoil, leaning back (0.40). */
  hit: { start: 0, touch: 0.15, flinch: 0.4 },
  /** fall.001: standing, balance lost (1.05) → body on the ground (2.05) → lies still to the end. */
  fall: { start: 1.05, down: 2.05 },
  /** victory_celebration.001: rest → arms rising (0.35) → both arms overhead (1.15) → pumping until ~4.0. */
  victory: { start: 0.35, raised: 1.15, hold: 3.6 },
} as const;

/** Clip lengths as exported from Tripo3D (seconds). The animator reads the real duration from each loaded clip. */
export const CLIP_DURATION = {
  idle: 15.375,
  run: 1.308,
  walk: 2.6,
  slash: 6.642,
  cast: 5.442,
  guard: 2.275,
  hit: 1.342,
  fall: 3.042,
  victory: 5.708,
} as const;

/** Playback rates for the cycle clips (clip seconds per timeline second). */
export const ANIM_RATES = {
  /** Humanoid sprint (1.308 s cycle) played at 1.35× so a 0.4–0.64 s approach shows most of a stride cycle. */
  run: 1.35,
  /** Quadruped walk (2.6 s cycle) driven at 2× as a charge for the mounted knight. */
  walk: 2,
  /** Slow guard sway while the attacker closes in. */
  guard: 0.6,
} as const;

/** Cross-fade length between two clips, in seconds. */
export const ANIM_CROSSFADE = 0.12;

/**
 * Maps an exported clip name to the role it can play.
 * Exported names carry a numeric suffix (`slash.001`, `preset:quadruped:walk.001`).
 */
export function roleOfClip(name: string): AnimRole | null {
  const base = name.toLowerCase().replace(/\.\d+$/, '');
  if (!base) return null;
  if (base.startsWith('idle')) return 'idle';
  if (base.startsWith('run')) return 'run';
  if (base.includes('walk')) return 'walk';
  if (base.startsWith('slash') || base.startsWith('chop') || base.startsWith('cast') || base.startsWith('attack') || base.includes('strike')) return 'attack';
  if (base.startsWith('box') || base.startsWith('guard') || base.startsWith('block') || base.startsWith('shield')) return 'guard';
  if (base.startsWith('hit') || base.startsWith('hurt') || base.startsWith('recoil')) return 'hit';
  if (base.startsWith('fall') || base.startsWith('defeat') || base.startsWith('die') || base.startsWith('death') || base.startsWith('knock')) return 'fall';
  if (base.startsWith('victory') || base.startsWith('cheer') || base.startsWith('win') || base.includes('celebrat')) return 'victory';
  return null;
}

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

function clamp01(value: number): number {
  return Math.max(0, Math.min(1, value));
}

/** Progress through [a, b], clamped. */
function span(t: number, a: number, b: number): number {
  return clamp01((t - a) / Math.max(1e-6, b - a));
}

function between(a: number, b: number, s: number): number {
  return a + (b - a) * s;
}

/** The swing clip a piece fights with, normalised to the same four key poses. */
function attackClip(piece: PieceType): { coil: number; raised: number; impact: number; follow: number } {
  if (piece === 'b') {
    const c = CLIP_WINDOWS.cast;
    return { coil: c.coil, raised: c.gather, impact: c.release, follow: c.follow };
  }
  return CLIP_WINDOWS.slash;
}

/** The mounted knight only has a quadruped walk cycle: it carries every locomotion state. */
function isMounted(piece: PieceType): boolean {
  return piece === 'n';
}

// ---------------------------------------------------------------------------
// Attacker
// ---------------------------------------------------------------------------

function quietAttacker(seq: BattleSequence, t: number): AnimState {
  const end = seq.phases.approachEnd;
  if (isMounted(seq.attacker.piece)) {
    return { role: 'walk', time: t * ANIM_RATES.walk, loop: true, since: 0 };
  }
  if (t <= end) {
    return { role: 'run', time: t * ANIM_RATES.run, loop: true, since: t };
  }
  if (seq.kind === 'checkmate') {
    // Delivering mate without a capture: settle, raise both arms while the enemy king falls, then lower them.
    const raiseAt = end + 0.25;
    const lowerAt = Math.max(raiseAt + 0.4, seq.duration - 0.9);
    if (t < raiseAt) {
      return { role: 'idle', time: t - end, loop: true, since: t - end };
    }
    if (t < lowerAt) {
      const v = CLIP_WINDOWS.victory;
      const raiseEnd = raiseAt + 0.5;
      const time = t < raiseEnd
        ? between(v.start, v.raised, span(t, raiseAt, raiseEnd))
        : Math.min(v.hold, v.raised + (t - raiseEnd));
      return { role: 'victory', time, loop: false, since: t - raiseAt };
    }
    return { role: 'idle', time: t - lowerAt, loop: true, since: t - lowerAt };
  }
  return { role: 'idle', time: t - end, loop: true, since: t - end };
}

function duelAttacker(seq: BattleSequence, t: number): AnimState {
  const plan = seq.duel!;
  const T = plan.times;
  const phases = seq.phases;
  if (isMounted(seq.attacker.piece)) {
    // The horse keeps galloping through the whole exchange; the rigid pose adds the rears, hops and spins.
    return { role: 'walk', time: t * ANIM_RATES.walk, loop: true, since: 0 };
  }
  const w = attackClip(seq.attacker.piece);
  const g = CLIP_WINDOWS.guard;

  // --- Approach: sprint to the staging point ---------------------------------
  if (t <= T.approachEnd) {
    return { role: 'run', time: t * ANIM_RATES.run, loop: true, since: t };
  }

  // --- Wind-up 1: coil, weapon rising ----------------------------------------
  if (t <= T.windup1End) {
    const s = span(t, T.approachEnd, T.windup1End);
    return { role: 'attack', time: between(w.coil, w.raised, s), loop: false, since: t - T.approachEnd };
  }

  // --- Strike 1: the downswing; the clip's impact lands on contact1 -----------
  if (t <= T.contact1) {
    const s = span(t, T.windup1End, T.contact1);
    return { role: 'attack', time: between(w.raised, w.impact, s), loop: false, since: t - T.windup1End };
  }

  // --- Rebound: follow through if the exchange continues, otherwise guard step -
  if (t <= T.reboundEnd) {
    const s = span(t, T.contact1, T.reboundEnd);
    if (!plan.hasCounter) {
      // Capture mate: no counter exchange, so the rebound becomes a ready step behind the guard.
      return { role: 'guard', time: between(g.ready, g.step, s), loop: false, since: t - T.contact1 };
    }
    return { role: 'attack', time: between(w.impact, w.follow, s), loop: false, since: t - T.contact1 };
  }

  // --- Counter: the attacker slips aside and sweeps up a guard ----------------
  if (plan.hasCounter && t <= T.contact2) {
    const s = span(t, T.counterStart, T.contact2);
    return { role: 'guard', time: between(g.ready, g.step, s), loop: false, since: t - T.counterStart };
  }

  // --- Parry: turn the counter aside and set the guard ------------------------
  if (plan.hasCounter && t <= T.parryEnd) {
    const s = span(t, T.contact2, T.parryEnd);
    return { role: 'guard', time: between(g.step, g.set, s), loop: false, since: t - T.contact2 };
  }

  // --- Wind-up 2: deep coil for the finisher ----------------------------------
  if (t <= T.windup2End) {
    const s = span(t, T.parryEnd, T.windup2End);
    return { role: 'attack', time: between(w.coil, w.raised, s), loop: false, since: t - T.parryEnd };
  }

  // --- Finisher: the clip's impact lands on contact3 ---------------------------
  if (t <= T.contact3) {
    const s = span(t, T.windup2End, T.contact3);
    return { role: 'attack', time: between(w.raised, w.impact, s), loop: false, since: t - T.windup2End };
  }

  // --- Hit-stop: hold the impact pose for a beat -------------------------------
  if (t <= T.victoryStart) {
    return { role: 'attack', time: w.impact, loop: false, since: t - T.contact3 };
  }

  // --- Victory: both arms go overhead ------------------------------------------
  if (t <= T.victoryEnd) {
    const v = CLIP_WINDOWS.victory;
    const s = span(t, T.victoryStart, T.victoryEnd);
    return { role: 'victory', time: between(v.start, v.raised, s), loop: false, since: t - T.victoryStart };
  }

  // --- Settle on the square and breathe (the idle clip also absorbs the fade) ---
  return { role: 'idle', time: t - T.victoryEnd, loop: true, since: t - T.victoryEnd };
}

/** Animation state of the moving attacker at sequence time `time`. */
export function attackerAnimation(seq: BattleSequence, time: number): AnimState {
  const t = Math.max(0, time);
  if (!seq.duel) return quietAttacker(seq, t);
  return duelAttacker(seq, t);
}

// ---------------------------------------------------------------------------
// Defender (only present for captures, which always carry a duel plan)
// ---------------------------------------------------------------------------

/** Animation state of the defender at sequence time `time`, or null when nothing is being captured. */
export function defenderAnimation(seq: BattleSequence, time: number): AnimState | null {
  const plan = seq.duel;
  const defender = seq.defender;
  if (!plan || !defender) return null;
  const t = Math.max(0, time);
  const T = plan.times;
  const phases = seq.phases;

  if (isMounted(defender.piece)) {
    // Quadruped: the walk cycle carries the fight; the rigid topple takes over from the killing blow.
    if (t <= T.contact3) return { role: 'walk', time: t * ANIM_RATES.walk, loop: true, since: 0 };
    return { role: 'fall', time: CLIP_WINDOWS.fall.down, loop: false, since: t - T.contact3 };
  }

  const w = attackClip(defender.piece);
  const g = CLIP_WINDOWS.guard;
  const h = CLIP_WINDOWS.hit;
  const f = CLIP_WINDOWS.fall;

  // --- Ready guard while the attacker closes in (slow loop) --------------------
  if (t <= T.approachEnd) {
    return { role: 'guard', time: t * ANIM_RATES.guard, loop: true, since: t };
  }

  // --- Brace behind the guard ---------------------------------------------------
  if (t <= T.windup1End) {
    return { role: 'guard', time: t * ANIM_RATES.guard, loop: false, since: t - T.approachEnd };
  }

  // --- Hold the block as the first blow comes in --------------------------------
  if (t <= T.contact1) {
    return { role: 'guard', time: t * ANIM_RATES.guard, loop: false, since: t - T.windup1End };
  }

  // --- Block impact: rocked onto the back foot ---------------------------------
  if (t <= T.reboundEnd) {
    const s = span(t, T.contact1, T.reboundEnd);
    return { role: 'hit', time: between(h.start, h.flinch, s), loop: false, since: t - T.contact1 };
  }

  // --- Counter-attack: step in and swing (the swing lands on contact2) ---------
  if (plan.hasCounter && t <= T.contact2) {
    const s = span(t, T.counterStart, T.contact2);
    return { role: 'attack', time: between(w.coil, w.impact, s), loop: false, since: t - T.counterStart };
  }

  // --- Parried: thrown back ------------------------------------------------------
  if (plan.hasCounter && t <= T.parryEnd) {
    const s = span(t, T.contact2, T.parryEnd);
    return { role: 'hit', time: between(h.start, h.flinch, s), loop: false, since: t - T.contact2 };
  }

  // --- Brace for the finisher ----------------------------------------------------
  if (t <= T.windup2End) {
    const s = span(t, T.parryEnd, T.windup2End);
    return { role: 'guard', time: between(g.ready, g.brace, s), loop: false, since: t - T.parryEnd };
  }

  // --- Flinch behind the guard as the finisher comes in ---------------------------
  if (t <= T.contact3) {
    const s = span(t, T.windup2End, T.contact3);
    return { role: 'guard', time: between(g.brace, g.step, s), loop: false, since: t - T.windup2End };
  }

  // --- Hit-stop: the killing blow connects ---------------------------------------
  if (t <= phases.deathStart) {
    const s = span(t, T.contact3, phases.deathStart);
    return { role: 'hit', time: between(h.start, h.touch, s), loop: false, since: t - T.contact3 };
  }

  // --- Death: stagger and fall to the ground -------------------------------------
  if (t <= phases.deathEnd) {
    const s = span(t, phases.deathStart, phases.deathEnd);
    return { role: 'fall', time: between(f.start, f.down, s), loop: false, since: t - phases.deathStart };
  }

  // --- Fallen: lie still at the ground pose while the body fades ------------------
  return { role: 'fall', time: f.down, loop: false, since: t - phases.deathEnd };
}

// ---------------------------------------------------------------------------
// Checkmated king and castling rook
// ---------------------------------------------------------------------------

/** Animation state of the losing king in a checkmate cinematic, or null when there is no royal beat. */
export function kingAnimation(seq: BattleSequence, time: number): AnimState | null {
  if (!seq.checkmate) return null;
  const t = Math.max(0, time);
  const ph = seq.phases;
  const royalStart = ph.royalStart ?? 0;
  const royalFallAt = ph.royalFallAt ?? royalStart + 0.5;
  const royalEnd = ph.royalEnd ?? royalFallAt + 0.9;
  const h = CLIP_WINDOWS.hit;
  const f = CLIP_WINDOWS.fall;

  // Standing on guard while the battle resolves.
  if (t < royalStart) {
    return { role: 'guard', time: t * ANIM_RATES.guard, loop: true, since: t };
  }
  // The royal hit: stagger back on the hit clip.
  if (t < royalFallAt) {
    const s = span(t, royalStart, royalFallAt);
    return { role: 'hit', time: between(h.start, h.flinch, s), loop: false, since: t - royalStart };
  }
  // The crown falls: topple with the fall clip.
  if (t <= royalEnd) {
    const s = span(t, royalFallAt, royalEnd);
    return { role: 'fall', time: between(f.start, f.down, s), loop: false, since: t - royalFallAt };
  }
  // Lying on the field.
  return { role: 'fall', time: f.down, loop: false, since: t - royalEnd };
}

/** Animation state of the castling rook, or null when the move does not castle. */
export function secondaryAnimation(seq: BattleSequence, time: number): AnimState | null {
  if (!seq.secondary) return null;
  const t = Math.max(0, time);
  const end = seq.phases.approachEnd;
  if (t <= end) return { role: 'run', time: t * ANIM_RATES.run, loop: true, since: t };
  return { role: 'idle', time: t - end, loop: true, since: t - end };
}
