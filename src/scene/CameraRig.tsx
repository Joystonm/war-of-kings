import { useEffect, useMemo, useRef } from 'react';
import * as THREE from 'three';
import { useFrame, useThree } from '@react-three/fiber';
import { OrbitControls } from '@react-three/drei';
import type { OrbitControls as OrbitControlsImpl } from 'three-stdlib';
import { useGameStore } from '../game/gameState.ts';
import { sceneRefs } from './sceneRefs.ts';
import { timeControl } from './timeControl.ts';
import type { CameraPreset, CameraView } from '../game/types.ts';

interface Pose3 {
  pos: [number, number, number];
  target: [number, number, number];
}

export const CAMERA_PRESETS: Record<CameraPreset, Pose3> = {
  // Classic three-quarter view from White's side, the whole board in frame.
  default: { pos: [0, 8.4, 9.8], target: [0, 0.35, 0.3] },
  // High tactical overview.
  tactical: { pos: [0, 13.4, 6.2], target: [0, 0, 0.1] },
  // Low, dramatic angle for screenshots and atmosphere.
  dramatic: { pos: [-7.4, 3.5, 8.9], target: [0, 0.95, 0.2] },
};

export const MENU_CAMERA_START = new THREE.Vector3(3.4, 6.6, 11.6);

const tmpDir = new THREE.Vector3();
const tmpSide = new THREE.Vector3();
const desiredPos = new THREE.Vector3();
const desiredTarget = new THREE.Vector3();
const shakeTarget = new THREE.Vector3();
/** How long a cue's camera shake lasts (seconds of sequence time). */
const SHAKE_DURATION = 0.34;

/** World half-width that must stay in frame in Board View (board + carved frame + margin). */
const BOARD_FIT_HALF_WIDTH = 5.7;
const DEFAULT_PRESET_DISTANCE = Math.hypot(
  CAMERA_PRESETS.default.pos[0] - CAMERA_PRESETS.default.target[0],
  CAMERA_PRESETS.default.pos[1] - CAMERA_PRESETS.default.target[1],
  CAMERA_PRESETS.default.pos[2] - CAMERA_PRESETS.default.target[2],
);

/**
 * Distance multiplier for the board presets. On wide screens the presets already frame the whole
 * board (factor 1); on narrow or portrait screens the camera pulls back along the same line of
 * sight so the board still fits the viewport width and every square stays tappable.
 */
function boardFitScale(cam: THREE.PerspectiveCamera): number {
  const aspect = Math.max(0.3, cam.aspect || 1);
  const halfTanV = Math.tan(THREE.MathUtils.degToRad(cam.fov) / 2);
  const needed = BOARD_FIT_HALF_WIDTH / (halfTanV * aspect);
  return THREE.MathUtils.clamp(needed / DEFAULT_PRESET_DISTANCE, 1, 4);
}

/** Returns a preset pose with its position pushed back from the target by `scale`. */
function fittedPose(preset: CameraPreset, scale: number): { pos: [number, number, number]; target: [number, number, number] } {
  const p = CAMERA_PRESETS[preset];
  return {
    pos: [
      p.target[0] + (p.pos[0] - p.target[0]) * scale,
      p.target[1] + (p.pos[1] - p.target[1]) * scale,
      p.target[2] + (p.pos[2] - p.target[2]) * scale,
    ],
    target: p.target,
  };
}

/**
 * Camera director: user orbit in Board View, cinematic auto-framing in Combat
 * View (captures / checkmate), a slow orbit in Victory View, and a drifting
 * showcase orbit behind the main menu.
 */
export function CameraRig() {
  const controlsRef = useRef<OrbitControlsImpl>(null);
  const { camera, gl } = useThree();

  const view = useGameStore((s) => s.cameraView);
  const preset = useGameStore((s) => s.cameraPreset);
  const cinematics = useGameStore((s) => s.settings.cinematics);
  const phase = useGameStore((s) => s.phase);

  const effectiveView: CameraView = view === 'combat' && !cinematics ? 'board' : view;

  const prevView = useRef<CameraView | null>(null);
  const prevPreset = useRef<CameraPreset | null>(null);
  const savedPos = useRef(new THREE.Vector3(...CAMERA_PRESETS.default.pos));
  const savedTarget = useRef(new THREE.Vector3(...CAMERA_PRESETS.default.target));
  const transition = useRef<{ pos: THREE.Vector3; target: THREE.Vector3; speed: number } | null>(null);
  const lookAt = useRef(new THREE.Vector3(0, 0.6, 0));
  /** Un-shaken camera position during Combat View, so shake never drifts the base pose. */
  const combatBasePos = useRef(new THREE.Vector3(...MENU_CAMERA_START.toArray()));
  const combatTime = useRef(0);
  const royalBlend = useRef(0);
  const clock = useRef(0);
  const introDone = useRef(false);

  // Start in the menu showcase pose rather than at the origin.
  useEffect(() => {
    camera.position.copy(MENU_CAMERA_START);
    camera.lookAt(0, 0.6, 0);
    lookAt.current.set(0, 0.6, 0);
    // Start from a pose that fits this viewport (matters on portrait phones).
    const start = fittedPose('default', boardFitScale(camera as THREE.PerspectiveCamera));
    savedPos.current.set(...start.pos);
    savedTarget.current.set(...start.target);
    sceneRefs.camera = camera;
    sceneRefs.canvas = gl.domElement;
    return () => {
      if (sceneRefs.camera === camera) sceneRefs.camera = null;
      if (sceneRefs.canvas === gl.domElement) sceneRefs.canvas = null;
    };
  }, [camera, gl]);

  const defaultPose = useMemo(() => CAMERA_PRESETS.default, []);

  useFrame((_, delta) => {
    const controls = controlsRef.current;
    if (!controls) return;
    const dt = Math.min(delta, 0.25) * timeControl.scale;
    clock.current += dt;
    const cam = camera as THREE.PerspectiveCamera;

    // --- View / preset change detection -----------------------------------
    if (prevView.current !== effectiveView) {
      const prev = prevView.current;
      prevView.current = effectiveView;
      if (prev === 'board' && effectiveView !== 'board') {
        // Remember where the player was looking so Board View can be restored.
        savedPos.current.copy(cam.position);
        savedTarget.current.copy(controls.target);
        combatTime.current = 0;
        royalBlend.current = 0;
        cam.getWorldDirection(tmpDir);
        lookAt.current.copy(cam.position).addScaledVector(tmpDir, 8);
      }
      if (effectiveView === 'board') {
        transition.current = { pos: savedPos.current.clone(), target: savedTarget.current.clone(), speed: 4.6 };
      } else {
        transition.current = null;
        if (effectiveView === 'combat') combatBasePos.current.copy(cam.position);
      }
      introDone.current = true;
    }
    if (prevPreset.current !== preset) {
      const changed = prevPreset.current !== null;
      prevPreset.current = preset;
      const p = fittedPose(preset, boardFitScale(cam));
      savedPos.current.set(...p.pos);
      savedTarget.current.set(...p.target);
      if (changed && effectiveView === 'board') {
        transition.current = { pos: savedPos.current.clone(), target: savedTarget.current.clone(), speed: 4.4 };
      }
    }
    if (!introDone.current) {
      introDone.current = true;
    }

    // --- Board view: orbit controls with smooth transitions ----------------
    if (effectiveView === 'board') {
      // Let narrow screens zoom out far enough to see the fitted board pose.
      const fit = boardFitScale(cam);
      controls.maxDistance = 18.5 * fit;
      controls.minDistance = 6.2;
      const tr = transition.current;
      if (tr) {
        controls.enabled = false;
        const k = 1 - Math.exp(-dt * tr.speed);
        cam.position.lerp(tr.pos, k);
        controls.target.lerp(tr.target, k);
        cam.lookAt(controls.target);
        if (cam.position.distanceTo(tr.pos) < 0.015 && controls.target.distanceTo(tr.target) < 0.008) {
          cam.position.copy(tr.pos);
          controls.target.copy(tr.target);
          transition.current = null;
          controls.enabled = true;
          controls.update();
        }
      } else {
        if (!controls.enabled) {
          controls.enabled = true;
          controls.update();
        }
        controls.update();
      }
      // Keep the saved pose fresh while the player orbits (only when the user is in control).
      if (!transition.current) {
        savedPos.current.copy(cam.position);
        savedTarget.current.copy(controls.target);
      }
      return;
    }

    // --- Cinematic views ---------------------------------------------------
    controls.enabled = false;
    combatTime.current += dt;
    const t = clock.current;

    if (effectiveView === 'menu') {
      const radius = 12.4;
      const angle = 0.3 + t * 0.075;
      const height = 6.0 + 0.55 * Math.sin(t * 0.17);
      desiredPos.set(Math.sin(angle) * radius, height, Math.cos(angle) * radius);
      desiredTarget.set(0, 0.55, 0);
    } else if (effectiveView === 'combat') {
      const state = useGameStore.getState();
      const seq = state.activeSequence;
      const [fx, fz] = state.cameraFocus;

      // Perpendicular to the line of attack, on White's (near) side of the board.
      let dirX = 0;
      let dirZ = -1;
      if (seq) {
        const dx = seq.attacker.toPos[0] - seq.attacker.fromPos[0];
        const dz = seq.attacker.toPos[1] - seq.attacker.fromPos[1];
        const len = Math.hypot(dx, dz) || 1;
        dirX = dx / len;
        dirZ = dz / len;
      }
      let sideX = -dirZ;
      let sideZ = dirX;
      if (sideZ < -0.05 || (Math.abs(sideZ) <= 0.05 && sideX < 0)) {
        sideX = -sideX;
        sideZ = -sideZ;
      }

      const dur = seq?.duration ?? 2;
      const progress = Math.min(1, combatTime.current / Math.max(0.5, dur));
      const push = 1 - 0.14 * progress;
      const dist = 4.75 * push;
      desiredPos.set(fx + sideX * dist - dirX * 0.75, 2.3 - 0.15 * progress, fz + sideZ * dist - dirZ * 0.75);
      desiredTarget.set(fx, 0.62, fz);

      // On checkmate, glide round to the fallen king for the royal-defeat beat.
      const royalStart = seq?.phases.royalStart;
      const inRoyal = Boolean(seq?.checkmate) && royalStart !== undefined && combatTime.current >= royalStart;
      royalBlend.current = THREE.MathUtils.damp(royalBlend.current, inRoyal ? 1 : 0, 2.6, dt);
      if (seq?.checkmate && royalBlend.current > 0.001) {
        const [kx, kz] = seq.checkmate.kingPos;
        const royalPos = new THREE.Vector3(kx + sideX * 3.5, 1.7, kz + sideZ * 3.5);
        const royalTarget = new THREE.Vector3(kx, 0.5, kz);
        desiredPos.lerp(royalPos, royalBlend.current);
        desiredTarget.lerp(royalTarget, royalBlend.current);
      }
    } else if (effectiveView === 'victory') {
      const [fx, fz] = useGameStore.getState().cameraFocus;
      const angle = 0.65 + t * 0.16;
      const radius = 4.5 + 0.25 * Math.sin(t * 0.3);
      desiredPos.set(fx + Math.sin(angle) * radius, 2.05 + 0.15 * Math.sin(t * 0.4), fz + Math.cos(angle) * radius);
      desiredTarget.set(fx, 0.55, fz);
    } else {
      desiredPos.copy(MENU_CAMERA_START);
      desiredTarget.set(0, 0.6, 0);
    }

    const k = 1 - Math.exp(-dt * (effectiveView === 'menu' ? 2.2 : 4.4));
    if (effectiveView === 'combat') {
      combatBasePos.current.lerp(desiredPos, k);
      cam.position.copy(combatBasePos.current);
    } else {
      cam.position.lerp(desiredPos, k);
    }
    lookAt.current.lerp(desiredTarget, k);
    cam.lookAt(lookAt.current);

    // --- Impact shake: every blow that carries a `shake` cue punches the camera ---
    if (effectiveView === 'combat') {
      const seq = useGameStore.getState().activeSequence;
      let shake = 0;
      if (seq) {
        for (const cue of seq.cues) {
          if (!cue.shake) continue;
          const s = (combatTime.current - cue.at) / SHAKE_DURATION;
          if (s >= 0 && s < 1) shake += cue.shake * (1 - s) * (1 - s);
        }
      }
      if (shake > 0.001) {
        const amp = 0.085 * Math.min(1.5, shake);
        const w = clock.current;
        cam.position.x += Math.sin(w * 71) * amp;
        cam.position.y += Math.sin(w * 93 + 1.3) * amp * 0.7;
        cam.position.z += Math.cos(w * 83 + 0.4) * amp;
        shakeTarget.copy(lookAt.current);
        shakeTarget.x += Math.sin(w * 67 + 0.7) * amp * 0.5;
        shakeTarget.y += Math.cos(w * 79 + 0.2) * amp * 0.4;
        cam.lookAt(shakeTarget);
      }
    }
  });

  return (
    <OrbitControls
      ref={controlsRef}
      makeDefault
      enableDamping
      dampingFactor={0.085}
      enablePan={false}
      rotateSpeed={0.62}
      zoomSpeed={0.75}
      minDistance={6.2}
      maxDistance={18.5}
      minPolarAngle={0.28}
      maxPolarAngle={1.36}
      target={defaultPose.target}
      enabled={effectiveView === 'board'}
    />
  );
}

/** Kept for the HUD: lets UI code read the current camera view label. */
export function cameraViewLabel(view: CameraView, phase: string): string {
  if (phase === 'menu') return 'Battlefield';
  switch (view) {
    case 'combat':
      return 'Combat View';
    case 'victory':
      return 'Victory View';
    case 'menu':
      return 'Battlefield';
    default:
      return 'Board View';
  }
}

// Suppress unused warnings for helper vectors kept for clarity.
void tmpSide;
