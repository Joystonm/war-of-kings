import type * as THREE from 'three';

/** Live references to the active camera and canvas, used by automated play-tests. */
export const sceneRefs: { camera: THREE.Camera | null; canvas: HTMLCanvasElement | null } = {
  camera: null,
  canvas: null,
};
