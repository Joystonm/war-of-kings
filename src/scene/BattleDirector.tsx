import { useRef } from 'react';
import * as THREE from 'three';
import { useFrame } from '@react-three/fiber';
import { audio } from '../audio/audio.ts';
import {
  attackerAnimation,
  defenderAnimation,
  kingAnimation,
  secondaryAnimation,
} from '../game/duelAnimation.ts';
import { useGameStore } from '../game/gameState.ts';
import { evaluateSequence, type Pose } from '../game/sequence.ts';
import { applyGroupOpacity } from './modelLoader.ts';
import type { PieceAnimator } from './pieceAnimator.ts';
import { getGlowTexture } from './textures.ts';
import { PieceModel } from './PieceModel.tsx';
import { vfx } from './vfx.ts';
import { timeControl } from './timeControl.ts';

/** Read by the debug snapshot so automated tests can observe the battle clock and the skeletal clips. */
export const battleDebug: {
  id: string | null;
  t: number;
  phase: string;
  attackerAnim: string;
  defenderAnim: string;
  secondaryAnim: string;
  kingAnim: string;
} = { id: null, t: 0, phase: 'idle', attackerAnim: '', defenderAnim: '', secondaryAnim: '', kingAnim: '' };

/**
 * `rigid` scales the procedural body attitude (lean, tilt, squash). Rigged humanoids set it to 0
 * because their skeletal clip now supplies the motion, keeping only travel, heading and scale;
 * the quadruped knight (walk cycle only) keeps the procedural pose for its rears and spins.
 */
function applyPose(group: THREE.Group | null | undefined, pose: Pose | null | undefined, rigid = 1) {
  if (!group || !pose) return;
  group.visible = pose.visible;
  group.position.set(pose.x, pose.y, pose.z);
  group.rotation.set(pose.rotX * rigid, pose.rotY, pose.rotZ * rigid, 'YXZ');
  // Squash & stretch: > 0 crouches (wider, lower), < 0 stretches tall (narrower, higher).
  const squash = (pose.squash ?? 0) * rigid;
  group.scale.set(pose.scale * (1 + squash * 0.45), pose.scale * (1 - squash), pose.scale * (1 + squash * 0.45));
}

/**
 * Drives the cinematic battle that accompanies every move.
 *
 * The chess result is already final when a sequence starts (chess.js applied it
 * synchronously in the store). This component only *shows* the battle: it renders
 * ghost copies of the attacker, defender, castling rook and (on mate) the losing
 * king, fires sound/VFX cues at the right moments, and calls completeSequence()
 * when the timeline ends. It can never change the outcome.
 */
export function BattleDirector() {
  const sequence = useGameStore((s) => s.activeSequence);

  const attackerRef = useRef<THREE.Group>(null);
  const defenderRef = useRef<THREE.Group>(null);
  const secondaryRef = useRef<THREE.Group>(null);
  const kingRef = useRef<THREE.Group>(null);
  const projectileRef = useRef<THREE.Group>(null);
  const attackerAnimRef = useRef<PieceAnimator | null>(null);
  const defenderAnimRef = useRef<PieceAnimator | null>(null);
  const secondaryAnimRef = useRef<PieceAnimator | null>(null);
  const kingAnimRef = useRef<PieceAnimator | null>(null);

  const timeRef = useRef(0);
  const sequenceIdRef = useRef<string | null>(null);
  const cueIndexRef = useRef(0);
  const finishedRef = useRef(false);

  useFrame((_, delta) => {
    const state = useGameStore.getState();
    const active = state.activeSequence;
    if (!active) {
      sequenceIdRef.current = null;
      battleDebug.id = null;
      battleDebug.phase = 'idle';
      battleDebug.attackerAnim = '';
      battleDebug.defenderAnim = '';
      battleDebug.secondaryAnim = '';
      battleDebug.kingAnim = '';
      return;
    }
    if (sequenceIdRef.current !== active.id) {
      sequenceIdRef.current = active.id;
      timeRef.current = 0;
      cueIndexRef.current = 0;
      finishedRef.current = false;
    }
    if (finishedRef.current) return;

    const speed = state.settings.cinematics ? 1 : 2.6;
    // Clamp only protects against long stalls (tab switch): at 4+ FPS the battle plays at true speed,
    // and even on a very slow device the cinematic keeps moving instead of crawling.
    timeRef.current += Math.min(delta, 0.25) * speed * timeControl.scale;
    const t = timeRef.current;

    // Fire every cue whose moment has arrived (sounds are panned by world x).
    while (cueIndexRef.current < active.cues.length && active.cues[cueIndexRef.current].at <= t) {
      const cue = active.cues[cueIndexRef.current];
      cueIndexRef.current += 1;
      const pos = cue.position ?? [0, 0];
      if (cue.sound) {
        audio.playAt(cue.sound, pos[0], { volume: Math.min(1, 0.85 * (cue.intensity ?? 1)) });
      }
      if (cue.effect) {
        vfx.spawn(cue.effect, pos, cue.intensity ?? 1);
      }
    }

    const frame = evaluateSequence(active, t);

    // Skeletal clips: the playhead of each fighter's clip is scrubbed from the same clock as the
    // rigid poses, so the clips' key poses (raised weapon, impact, ground contact) land on the beats.
    const attackerAnim = attackerAnimRef.current;
    if (attackerAnim) attackerAnim.apply(attackerAnimation(active, t));
    const defenderAnim = defenderAnimRef.current;
    if (defenderAnim && frame.defender) {
      const state = defenderAnimation(active, t);
      if (state) defenderAnim.apply(state);
    }
    const secondaryAnim = secondaryAnimRef.current;
    if (secondaryAnim) {
      const state = secondaryAnimation(active, t);
      if (state) secondaryAnim.apply(state);
    }
    const kingAnim = kingAnimRef.current;
    if (kingAnim) {
      const state = kingAnimation(active, t);
      if (state) kingAnim.apply(state);
    }

    applyPose(attackerRef.current, frame.attacker, attackerAnim?.rigidBody ? 0 : 1);
    applyPose(defenderRef.current, frame.defender, defenderAnim?.rigidBody ? 0 : 1);
    applyPose(secondaryRef.current, frame.secondary, secondaryAnim?.rigidBody ? 0 : 1);
    applyPose(kingRef.current, frame.king, kingAnim?.rigidBody ? 0 : 1);

    battleDebug.attackerAnim = attackerAnim?.debugLabel ?? '';
    battleDebug.defenderAnim = defenderAnim?.debugLabel ?? '';
    battleDebug.secondaryAnim = secondaryAnim?.debugLabel ?? '';
    battleDebug.kingAnim = kingAnim?.debugLabel ?? '';

    if (defenderRef.current && frame.defender) {
      applyGroupOpacity(defenderRef.current, frame.defender.opacity);
    }

    const proj = projectileRef.current;
    if (proj) {
      const p = frame.projectile;
      if (p && p.visible) {
        proj.visible = true;
        proj.position.set(p.x, p.y, p.z);
        const pulse = 0.85 + 0.25 * Math.sin(p.progress * Math.PI * 6);
        proj.scale.setScalar((p.scale ?? 1) * pulse);
      } else {
        proj.visible = false;
      }
    }

    battleDebug.id = active.id;
    battleDebug.t = t;
    battleDebug.phase = frame.cameraPhase;

    if (frame.finished) {
      finishedRef.current = true;
      state.completeSequence(active.id);
    }
  });

  if (!sequence) return null;

  return (
    <group name="battle-director">
      {/* Attacker ghost */}
      <PieceModel
        key={`attacker-${sequence.id}`}
        ghost
        type={sequence.attacker.piece}
        color={sequence.attacker.color}
        groupRef={attackerRef}
        animatorRef={attackerAnimRef}
        rotationOrder="YXZ"
      />
      {/* Defender ghost (the engine already removed the captured piece) */}
      {sequence.defender ? (
        <PieceModel
          key={`defender-${sequence.id}`}
          ghost
          type={sequence.defender.piece}
          color={sequence.defender.color}
          groupRef={defenderRef}
          animatorRef={defenderAnimRef}
          rotationOrder="YXZ"
        />
      ) : null}
      {/* Castling rook */}
      {sequence.secondary ? (
        <PieceModel
          key={`rook-${sequence.id}`}
          ghost
          type="r"
          color={sequence.secondary.color}
          groupRef={secondaryRef}
          animatorRef={secondaryAnimRef}
          rotationOrder="YXZ"
        />
      ) : null}
      {/* The losing king in a checkmate royal-defeat cinematic */}
      {sequence.checkmate ? (
        <PieceModel
          key={`king-${sequence.id}`}
          ghost
          type="k"
          color={sequence.checkmate.loser}
          groupRef={kingRef}
          animatorRef={kingAnimRef}
          rotationOrder="YXZ"
        />
      ) : null}
      {/* Battle cleric's holy bolt */}
      {sequence.ranged && sequence.move.isCapture ? (
        <group ref={projectileRef} visible={false}>
          <mesh>
            <sphereGeometry args={[0.085, 16, 12]} />
            <meshBasicMaterial color="#fff1c4" toneMapped={false} />
          </mesh>
          <sprite scale={[0.85, 0.85, 1]}>
            <spriteMaterial
              map={getGlowTexture('flash')}
              color="#ffd98a"
              transparent
              opacity={0.9}
              depthWrite={false}
              blending={THREE.AdditiveBlending}
              toneMapped={false}
            />
          </sprite>
          <pointLight color="#ffd890" intensity={7} distance={6} decay={2} />
        </group>
      ) : null}
    </group>
  );
}
