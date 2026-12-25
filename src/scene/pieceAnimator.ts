import * as THREE from 'three';
import { ANIM_CROSSFADE, roleOfClip, type AnimRole, type AnimState } from '../game/duelAnimation.ts';

/**
 * Role fallback chains: when a model does not export a clip for a role, the
 * next role in the chain is used instead. The mounted knight only exports a
 * quadruped walk cycle, so every role resolves to `walk` for it.
 */
const ROLE_FALLBACK: Record<AnimRole, AnimRole[]> = {
  idle: ['idle', 'walk'],
  run: ['run', 'walk', 'idle'],
  walk: ['walk', 'run', 'idle'],
  attack: ['attack', 'walk', 'run', 'idle'],
  guard: ['guard', 'idle', 'walk'],
  hit: ['hit', 'walk', 'run', 'idle'],
  fall: ['fall', 'hit', 'idle', 'walk'],
  victory: ['victory', 'guard', 'idle', 'walk'],
};

interface ClipEntry {
  action: THREE.AnimationAction;
  duration: number;
}

/**
 * Plays the skeletal clips baked into a Tripo3D rigged piece on one cloned
 * instance (its own skeleton), driven by the pure beat map in
 * `src/game/duelAnimation.ts`.
 *
 * The playhead is set explicitly every frame from `AnimState.time` and the
 * mixer is then advanced by zero: the clips are *scrubbed* deterministically
 * from the battle clock instead of free-running, so a frame rendered at time
 * `t` always shows the same pose (and the game's slow-motion / time control
 * stays in sync). Role changes cross-fade over `ANIM_CROSSFADE` seconds.
 */
export class PieceAnimator {
  /**
   * True for the five biped rigs that carry real combat clips: the skeletal
   * clip then supplies the body's lean, twist and crouch, so the battle
   * director reduces the procedural rigid pose to position, heading and scale.
   * The quadruped knight keeps the procedural rigid pose for its rears and spins.
   */
  readonly rigidBody: boolean;
  /** Roles with a clip on this model. */
  readonly roles: AnimRole[] = [];
  private readonly root: THREE.Object3D;
  private readonly mixer: THREE.AnimationMixer;
  private readonly entries = new Map<AnimRole, ClipEntry>();
  private current: ClipEntry | null = null;
  private previous: ClipEntry | null = null;
  private blend = 1;
  private label = 'none';

  constructor(root: THREE.Object3D, clips: THREE.AnimationClip[]) {
    this.root = root;
    this.mixer = new THREE.AnimationMixer(root);
    for (const clip of clips) {
      const role = roleOfClip(clip.name);
      if (!role || this.entries.has(role) || !(clip.duration > 0)) continue;
      const action = this.mixer.clipAction(clip);
      // The mixer is only ever advanced with delta 0 (the playhead is assigned by hand), so the
      // loop settings below merely keep the action active; wrapping and clamping are done in apply().
      action.setLoop(THREE.LoopRepeat, Infinity);
      action.clampWhenFinished = true;
      this.entries.set(role, { action, duration: clip.duration });
      this.roles.push(role);
    }
    this.rigidBody = this.entries.has('attack') && this.entries.has('idle');
    // Pose the skeleton before the first render so the bind pose is never shown.
    this.apply({ role: 'idle', time: 0, loop: true, since: 1 });
  }

  /** Role of the clip currently showing and its playhead, e.g. `attack@2.20` (for the debug snapshot). */
  get debugLabel(): string {
    return this.label;
  }

  private resolve(role: AnimRole): ClipEntry | null {
    const chain = ROLE_FALLBACK[role] ?? [role];
    for (const candidate of chain) {
      const entry = this.entries.get(candidate);
      if (entry) return entry;
    }
    return null;
  }

  /** Show the clip requested by `state`, cross-fading from the previous clip when the role changes. */
  apply(state: AnimState): void {
    const entry = this.resolve(state.role);
    if (!entry) return;
    const duration = entry.duration;
    let time = Number.isFinite(state.time) ? state.time : 0;
    if (state.loop) {
      time = ((time % duration) + duration) % duration;
    } else {
      time = Math.min(Math.max(time, 0), Math.max(0, duration - 1e-3));
    }
    const since = Math.max(0, Number.isFinite(state.since) ? state.since : 1);

    if (this.current !== entry) {
      if (this.previous) {
        this.previous.action.stop();
        this.previous = null;
      }
      if (this.current) this.previous = this.current;
      entry.action.reset();
      entry.action.enabled = true;
      entry.action.paused = false;
      entry.action.timeScale = 1;
      entry.action.time = time;
      entry.action.weight = 0;
      entry.action.play();
      this.current = entry;
      this.blend = this.previous ? Math.min(1, since / ANIM_CROSSFADE) : 1;
    } else if (this.previous) {
      // Keep the fade monotonic even if `since` restarts inside a multi-beat role (slash wind-up → strike → follow-through).
      this.blend = Math.min(1, Math.max(this.blend, since / ANIM_CROSSFADE));
    }

    const cur = this.current!;
    cur.action.time = time;
    if (this.previous) {
      if (this.blend >= 1) {
        this.previous.action.stop();
        this.previous = null;
        cur.action.weight = 1;
      } else {
        this.previous.action.weight = 1 - this.blend;
        cur.action.weight = this.blend;
      }
    } else {
      cur.action.weight = 1;
    }
    this.label = `${state.role}@${time.toFixed(2)}`;
    this.mixer.update(0);
  }

  /**
   * Board state: breathe on the idle clip. The mounted knight has no idle clip, so its walk cycle
   * is played slowly in place. `phase` (seconds) desynchronises pieces sharing the board.
   */
  idle(elapsed: number, phase = 0): void {
    const rate = this.entries.has('idle') ? 1 : 0.45;
    this.apply({ role: 'idle', time: elapsed * rate + phase, loop: true, since: 1 });
  }

  dispose(): void {
    this.mixer.stopAllAction();
    this.mixer.uncacheRoot(this.root);
    this.entries.clear();
    this.current = null;
    this.previous = null;
  }
}

export function createPieceAnimator(root: THREE.Object3D, clips: THREE.AnimationClip[]): PieceAnimator | null {
  if (!clips || clips.length === 0) return null;
  const animator = new PieceAnimator(root, clips);
  return animator.roles.length > 0 ? animator : null;
}
