import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { MeshoptDecoder } from 'three/examples/jsm/libs/meshopt_decoder.module.js';
import { clone as cloneSkeleton } from 'three/examples/jsm/utils/SkeletonUtils.js';
import type { PieceColor, PieceType } from '../game/types.ts';
import { PIECE_ASSETS, PIECE_ORDER, type PieceAssetSpec } from './assetManifest.ts';

export interface LoadedPieceModel {
  type: PieceType;
  spec: PieceAssetSpec;
  /** Normalised template: bottom-centre at origin, height = spec.targetHeight. Never rendered directly. */
  template: THREE.Group;
  /** Skeletal clips exported with the Tripo3D rig (in-place; empty for placeholders). */
  clips: THREE.AnimationClip[];
  /** True when the template contains skinned meshes driven by `clips`. */
  rigged: boolean;
  /** 'glb' when the Tripo3D asset loaded, 'placeholder' for the temporary procedural stand-in. */
  source: 'glb' | 'placeholder';
  height: number;
  radius: number;
  error?: string;
}

const cache = new Map<PieceType, LoadedPieceModel>();
const pending = new Map<PieceType, Promise<LoadedPieceModel>>();

function makeGltfLoader(): GLTFLoader {
  const loader = new GLTFLoader();
  loader.setMeshoptDecoder(MeshoptDecoder);
  return loader;
}

function disposeTemplate(template: THREE.Object3D) {
  template.traverse((obj) => {
    const mesh = obj as THREE.Mesh;
    if (mesh.isMesh) {
      mesh.geometry?.dispose();
    }
  });
}

/**
 * Yaw applied to each Tripo3D model at load time so its local forward becomes +Z,
 * the convention the whole game assumes (see baseHeading / headingToward).
 *
 * Measured from the generated GLBs: the five humanoid pieces (pawn, bishop, rook,
 * queen, king) were authored facing local +X, while the mounted knight faces local +Z.
 * Rotating the humanoids by -90 degrees about Y maps +X onto +Z (Three.js: rotation.y = -PI/2
 * sends (1,0,0) to (0,0,1)).
 */
const MODEL_FORWARD_YAW: Record<PieceType, number> = {
  p: -Math.PI / 2,
  n: 0,
  b: -Math.PI / 2,
  r: -Math.PI / 2,
  q: -Math.PI / 2,
  k: -Math.PI / 2,
};

export function modelForwardYaw(type: PieceType): number {
  return MODEL_FORWARD_YAW[type] ?? 0;
}

/** Horizontal hip drift (model units, piece is normalised to 1.0 tall) above which a clip is converted to in-place. */
const ROOT_PIN_THRESHOLD = 0.2;

/**
 * Converts clips with baked hip travel into in-place clips: the hips' horizontal (X/Z) track is
 * pinned to its first key while height (Y) is kept. The Tripo3D `run` clip propels the hips
 * ~3 model units forward (≈ 2.2 world units on a pawn) and `fall` slides the body sideways;
 * the game moves the piece itself along the duel path, so the clip must not add its own travel.
 * Clips that are already in place are returned untouched.
 */
export function prepareClips(clips: THREE.AnimationClip[]): THREE.AnimationClip[] {
  return clips.map((clip) => {
    let changed = false;
    const tracks = clip.tracks.map((track) => {
      if (!/hips\.position$/i.test(track.name)) return track;
      const values = (track as THREE.VectorKeyframeTrack).values;
      if (!values || values.length < 6) return track;
      const keys = Math.floor(values.length / 3);
      const dx = values[(keys - 1) * 3] - values[0];
      const dz = values[(keys - 1) * 3 + 2] - values[2];
      if (Math.hypot(dx, dz) <= ROOT_PIN_THRESHOLD) return track;
      const x0 = values[0];
      const z0 = values[2];
      const pinned = new Float32Array(values.length);
      pinned.set(values);
      for (let i = 0; i < keys; i++) {
        pinned[i * 3] = x0;
        pinned[i * 3 + 2] = z0;
      }
      changed = true;
      return new THREE.VectorKeyframeTrack(track.name, Array.from(track.times), pinned);
    });
    return changed ? new THREE.AnimationClip(clip.name, clip.duration, tracks) : clip;
  });
}

async function loadGlb(spec: PieceAssetSpec): Promise<{ template: THREE.Group; radius: number; clips: THREE.AnimationClip[]; rigged: boolean }> {
  const loader = makeGltfLoader();
  const gltf = await loader.loadAsync(spec.file);
  const model = gltf.scene;
  let rigged = false;
  // Rotate about the model's own origin first so the facing fix is part of the template;
  // the recentring below then measures the rotated geometry.
  const pivot = new THREE.Group();
  pivot.name = `wok-${spec.slug}-pivot`;
  pivot.rotation.y = modelForwardYaw(spec.type);
  pivot.add(model);
  pivot.updateMatrixWorld(true);
  const box = new THREE.Box3().setFromObject(pivot);
  const size = box.getSize(new THREE.Vector3());
  const center = box.getCenter(new THREE.Vector3());
  const scale = spec.targetHeight / Math.max(0.0001, size.y);

  const inner = new THREE.Group();
  inner.name = `wok-${spec.slug}-inner`;
  inner.add(pivot);
  inner.position.set(-center.x, -box.min.y, -center.z);

  const template = new THREE.Group();
  template.name = `wok-${spec.slug}-template`;
  template.add(inner);
  template.scale.setScalar(scale);

  template.traverse((obj) => {
    const mesh = obj as THREE.Mesh & { isSkinnedMesh?: boolean };
    if (mesh.isMesh) {
      mesh.castShadow = true;
      mesh.receiveShadow = true;
      // A skinned mesh's cached bounding sphere is computed from its rest pose, but the clips throw
      // the body well outside it (overhead swings, the fallen body lying a body-length from its root),
      // so skinned pieces skip frustum culling; static meshes keep it.
      mesh.frustumCulled = !mesh.isSkinnedMesh;
      if (mesh.isSkinnedMesh) rigged = true;
      // Some generated GLBs have double-sided cloth or thin plates; keep whatever the asset specifies.
      const materials = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
      for (const m of materials) {
        const std = m as THREE.MeshStandardMaterial;
        if (std.map) std.map.anisotropy = 8;
      }
    }
  });

  template.updateMatrixWorld(true);
  const clips = rigged ? prepareClips(gltf.animations ?? []) : [];
  return { template, radius: (Math.max(size.x, size.z) * scale) / 2, clips, rigged };
}

// ---------------------------------------------------------------------------
// Procedural stand-ins for models that have not been downloaded yet.
// These are temporary, clearly-labelled fallbacks; the real characters are the
// Tripo3D GLBs listed in assetManifest.ts.
// ---------------------------------------------------------------------------

function lathe(points: [number, number][], material: THREE.Material, segments = 28): THREE.Mesh {
  const geo = new THREE.LatheGeometry(points.map(([r, y]) => new THREE.Vector2(r, y)), segments);
  geo.computeVertexNormals();
  const mesh = new THREE.Mesh(geo, material);
  mesh.castShadow = true;
  mesh.receiveShadow = true;
  return mesh;
}

function box(w: number, h: number, d: number, material: THREE.Material, x: number, y: number, z: number, rx = 0, rz = 0): THREE.Mesh {
  const mesh = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), material);
  mesh.position.set(x, y, z);
  mesh.rotation.x = rx;
  mesh.rotation.z = rz;
  mesh.castShadow = true;
  mesh.receiveShadow = true;
  return mesh;
}

function placeholderMaterials(color: PieceColor): { body: THREE.MeshStandardMaterial; trim: THREE.MeshStandardMaterial } {
  if (color === 'w') {
    return {
      body: new THREE.MeshStandardMaterial({ color: 0xd6ccb8, roughness: 0.52, metalness: 0.28 }),
      trim: new THREE.MeshStandardMaterial({ color: 0xc9a45c, roughness: 0.3, metalness: 0.92 }),
    };
  }
  return {
    body: new THREE.MeshStandardMaterial({ color: 0x2f3038, roughness: 0.4, metalness: 0.68 }),
    trim: new THREE.MeshStandardMaterial({ color: 0x9a4a32, roughness: 0.34, metalness: 0.85 }),
  };
}

/** Builds a Staunton-inspired stand-in scaled to height 1 (wrapped/scaled by the caller). */
export function buildPlaceholder(type: PieceType, color: PieceColor): THREE.Group {
  const { body, trim } = placeholderMaterials(color);
  const g = new THREE.Group();
  g.name = `wok-placeholder-${type}-${color}`;
  const base: [number, number][] = [
    [0.0, 0.0], [0.3, 0.0], [0.3, 0.04], [0.27, 0.06], [0.25, 0.09], [0.2, 0.115],
  ];
  if (type === 'p') {
    g.add(lathe([...base, [0.16, 0.15], [0.1, 0.24], [0.075, 0.38], [0.085, 0.44], [0.13, 0.47], [0.13, 0.5], [0.07, 0.53], [0.0, 0.54]], body));
    const head = new THREE.Mesh(new THREE.SphereGeometry(0.15, 24, 18), body);
    head.position.y = 0.7;
    head.castShadow = true;
    g.add(head);
    g.add(lathe([[0.0, 0.52], [0.075, 0.52], [0.075, 0.55], [0.0, 0.55]], trim, 20));
    g.scale.setScalar(1 / 0.85);
  } else if (type === 'r') {
    g.add(lathe([...base, [0.21, 0.14], [0.2, 0.3], [0.19, 0.56], [0.23, 0.62], [0.25, 0.66], [0.25, 0.74], [0.17, 0.74], [0.17, 0.68], [0.0, 0.68]], body));
    for (let i = 0; i < 4; i++) {
      const a = (i / 4) * Math.PI * 2 + Math.PI / 4;
      g.add(box(0.11, 0.1, 0.11, body, Math.cos(a) * 0.19, 0.79, Math.sin(a) * 0.19));
    }
    g.add(lathe([[0.2, 0.55], [0.215, 0.55], [0.215, 0.6], [0.2, 0.6]], trim, 20));
    g.scale.setScalar(1 / 0.84);
  } else if (type === 'n') {
    g.add(lathe([...base, [0.2, 0.15], [0.17, 0.22], [0.15, 0.26], [0.0, 0.26]], body));
    // Stylised horse neck and head, facing local +Z.
    g.add(box(0.2, 0.44, 0.24, body, 0, 0.47, -0.02, 0.28));
    g.add(box(0.17, 0.18, 0.34, body, 0, 0.72, 0.11, 0.35));
    g.add(box(0.13, 0.13, 0.18, body, 0, 0.66, 0.27, 0.5));
    g.add(box(0.05, 0.12, 0.05, trim, -0.06, 0.83, 0.0, -0.1));
    g.add(box(0.05, 0.12, 0.05, trim, 0.06, 0.83, 0.0, -0.1));
    g.add(box(0.07, 0.34, 0.14, trim, 0, 0.55, -0.15, 0.28));
    g.add(lathe([[0.17, 0.2], [0.185, 0.2], [0.185, 0.245], [0.17, 0.245]], trim, 20));
    g.scale.setScalar(1 / 0.9);
  } else if (type === 'b') {
    g.add(lathe([...base, [0.15, 0.16], [0.09, 0.3], [0.08, 0.48], [0.12, 0.55], [0.12, 0.58], [0.07, 0.61], [0.13, 0.68], [0.12, 0.8], [0.06, 0.9], [0.0, 0.92]], body));
    const orb = new THREE.Mesh(new THREE.SphereGeometry(0.055, 18, 14), trim);
    orb.position.y = 0.96;
    orb.castShadow = true;
    g.add(orb);
    g.add(box(0.035, 0.14, 0.05, trim, 0.085, 0.78, 0, 0, -0.5));
    g.scale.setScalar(1 / 1.0);
  } else if (type === 'q') {
    g.add(lathe([...base, [0.16, 0.16], [0.1, 0.3], [0.085, 0.5], [0.12, 0.6], [0.16, 0.64], [0.17, 0.68], [0.11, 0.68], [0.1, 0.74], [0.14, 0.8], [0.0, 0.8]], body));
    for (let i = 0; i < 7; i++) {
      const a = (i / 7) * Math.PI * 2;
      const p = new THREE.Mesh(new THREE.SphereGeometry(0.035, 12, 10), trim);
      p.position.set(Math.cos(a) * 0.14, 0.82, Math.sin(a) * 0.14);
      p.castShadow = true;
      g.add(p);
    }
    const orb = new THREE.Mesh(new THREE.SphereGeometry(0.06, 18, 14), trim);
    orb.position.y = 0.9;
    orb.castShadow = true;
    g.add(orb);
    g.add(lathe([[0.13, 0.66], [0.155, 0.66], [0.155, 0.71], [0.13, 0.71]], trim, 24));
    g.scale.setScalar(1 / 0.96);
  } else {
    g.add(lathe([...base, [0.17, 0.16], [0.11, 0.3], [0.095, 0.52], [0.13, 0.62], [0.17, 0.66], [0.18, 0.7], [0.12, 0.7], [0.115, 0.77], [0.16, 0.82], [0.16, 0.86], [0.0, 0.86]], body));
    g.add(lathe([[0.14, 0.68], [0.17, 0.68], [0.17, 0.73], [0.14, 0.73]], trim, 24));
    g.add(box(0.06, 0.24, 0.06, trim, 0, 0.96, 0));
    g.add(box(0.18, 0.055, 0.06, trim, 0, 0.99, 0));
    g.scale.setScalar(1 / 1.08);
  }
  return g;
}

function buildPlaceholderModel(spec: PieceAssetSpec, error?: string): LoadedPieceModel {
  const template = buildPlaceholder(spec.type, 'w');
  // Re-tint-free template: placeholder materials are created per instance, so the
  // template only carries geometry. We keep a neutral instance for measurements.
  return {
    type: spec.type,
    spec,
    template,
    clips: [],
    rigged: false,
    source: 'placeholder',
    height: spec.targetHeight,
    radius: spec.radius,
    error,
  };
}

export function loadPieceModel(type: PieceType): Promise<LoadedPieceModel> {
  const cached = cache.get(type);
  if (cached) return Promise.resolve(cached);
  const inflight = pending.get(type);
  if (inflight) return inflight;

  const spec = PIECE_ASSETS[type];
  const promise = (async () => {
    let result: LoadedPieceModel;
    if (!spec.available) {
      result = buildPlaceholderModel(spec);
    } else {
      try {
        const { template, radius, clips, rigged } = await loadGlb(spec);
        result = {
          type,
          spec,
          template,
          clips,
          rigged,
          source: 'glb',
          height: spec.targetHeight,
          radius,
        };
      } catch (error) {
        // A missing or corrupt GLB must never block the game: fall back and report it.
        console.warn(`[WAR OF KINGS] Could not load ${spec.file}; using a temporary stand-in.`, error);
        result = buildPlaceholderModel(spec, error instanceof Error ? error.message : String(error));
      }
    }
    cache.set(type, result);
    pending.delete(type);
    return result;
  })();
  pending.set(type, promise);
  return promise;
}

export function getCachedModel(type: PieceType): LoadedPieceModel | null {
  return cache.get(type) ?? null;
}

export async function loadAllPieceModels(onProgress?: (loaded: number, total: number, type: PieceType, source: 'glb' | 'placeholder') => void): Promise<Record<PieceType, LoadedPieceModel>> {
  const total = PIECE_ORDER.length;
  let loaded = 0;
  const entries = await Promise.all(
    PIECE_ORDER.map(async (type) => {
      const model = await loadPieceModel(type);
      loaded += 1;
      onProgress?.(loaded, total, type, model.source);
      return [type, model] as const;
    }),
  );
  return Object.fromEntries(entries) as Record<PieceType, LoadedPieceModel>;
}

// White lifts the Tripo steel textures toward bright ivory-steel; Black darkens them to gunmetal with a crimson sheen.
const WHITE_TINT = new THREE.Color(1.3, 1.24, 1.12);
const BLACK_TINT = new THREE.Color(0.3, 0.29, 0.36);

export interface PieceInstance {
  group: THREE.Group;
  materials: THREE.MeshStandardMaterial[];
}

/**
 * Creates a renderable instance of a piece for one army.
 * White keeps the original Tripo textures; Black is the same geometry with a
 * darker gunmetal material variant, so no duplicate geometry is generated.
 */
export function createPieceInstance(loaded: LoadedPieceModel, color: PieceColor, options: { ghost?: boolean } = {}): PieceInstance {
  const materials: THREE.MeshStandardMaterial[] = [];
  const markGhost = (m: THREE.MeshStandardMaterial) => {
    if (options.ghost) {
      m.userData.ghost = true;
      m.transparent = true;
      m.depthWrite = true;
    }
  };

  if (loaded.source === 'placeholder') {
    const group = buildPlaceholder(loaded.type, color);
    const wrap = new THREE.Group();
    wrap.name = `wok-piece-${loaded.type}-${color}-placeholder`;
    wrap.add(group);
    wrap.scale.setScalar(loaded.height / Math.max(0.0001, measureHeight(group)));
    wrap.traverse((obj) => {
      const mesh = obj as THREE.Mesh;
      if (mesh.isMesh) {
        const mats = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
        for (const m of mats) {
          markGhost(m as THREE.MeshStandardMaterial);
          materials.push(m as THREE.MeshStandardMaterial);
        }
      }
    });
    wrap.userData.materials = materials;
    return { group: wrap, materials };
  }

  const cloned = cloneSkeleton(loaded.template) as THREE.Group;
  cloned.name = `wok-piece-${loaded.type}-${color}`;
  const tint = color === 'w' ? WHITE_TINT : BLACK_TINT;
  cloned.traverse((obj) => {
    const mesh = obj as THREE.Mesh;
    if (!mesh.isMesh) return;
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    const srcMats = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
    const clonedMats = srcMats.map((m) => {
      const std = (m as THREE.MeshStandardMaterial).clone() as THREE.MeshStandardMaterial;
      std.color = std.color.clone().multiply(tint);
      if (color === 'b') {
        std.roughness = Math.min(1, (std.roughness ?? 0.6) + 0.06);
        std.metalness = Math.min(1, (std.metalness ?? 0.5) + 0.08);
        // A faint crimson sheen marks the Black army even in shadow.
        if (std.emissive) std.emissive = new THREE.Color(0.04, 0.005, 0.004);
      } else if (std.emissive) {
        // Gentle ivory self-light so White warriors stay readable in the dark battlefield.
        std.emissive = new THREE.Color(0.085, 0.075, 0.055);
      }
      markGhost(std);
      materials.push(std);
      return std;
    });
    mesh.material = Array.isArray(mesh.material) ? clonedMats : clonedMats[0];
  });
  cloned.userData.materials = materials;
  return { group: cloned, materials };
}

/** Per-frame opacity update for ghost pieces (reads materials cached on the group). */
export function applyGroupOpacity(group: THREE.Object3D, opacity: number) {
  const materials = group.userData.materials as THREE.MeshStandardMaterial[] | undefined;
  if (!materials) return;
  const clamped = Math.max(0, Math.min(1, opacity));
  for (const m of materials) {
    m.opacity = clamped;
  }
}

function measureHeight(group: THREE.Group): number {
  group.updateMatrixWorld(true);
  const box = new THREE.Box3().setFromObject(group);
  return box.max.y - box.min.y;
}

/** Sets opacity on a piece instance (used for the defender's death fade). */
export function applyInstanceOpacity(instance: PieceInstance, opacity: number) {
  const clamped = Math.max(0, Math.min(1, opacity));
  for (const m of instance.materials) {
    if (!m) continue;
    if (m.userData.ghost) {
      m.opacity = clamped;
      continue;
    }
    const transparent = clamped < 0.995;
    if (m.transparent !== transparent) {
      m.transparent = transparent;
      m.needsUpdate = true;
    }
    m.opacity = clamped;
    m.depthWrite = !transparent || clamped > 0.6;
  }
}

export function disposeInstance(instance: PieceInstance) {
  for (const m of instance.materials) {
    m.dispose();
  }
}

export { disposeTemplate };
