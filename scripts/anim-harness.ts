// Animation preview harness for rigged Tripo3D GLBs (dev tool only, never shipped).
// Renders a contact sheet: one skinned clone per sample time, all driven by THREE.AnimationMixer.
//   ?model=/assets/models/white/pawn.glb&spec=slash:0:6.6:8&view=front
//   spec = "clip:start:end:steps" joined by ";"  (clip may be a substring of the clip name)
//   view = front (+Z camera) | back | side (+X camera) | q (three-quarter)
import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { MeshoptDecoder } from 'three/examples/jsm/libs/meshopt_decoder.module.js';
import { clone as cloneSkeleton } from 'three/examples/jsm/utils/SkeletonUtils.js';

declare global {
  interface Window {
    __ANIM_READY?: boolean;
    __ANIM_ERROR?: string;
    __ANIM_INFO?: unknown;
    __setAnim?: (index: number, t: number) => void;
  }
}

const params = new URLSearchParams(location.search);
const modelUrl = params.get('model') || '/assets/models/white/pawn.glb';
const spec = params.get('spec') || '0:0:1:4';
const view = params.get('view') || 'front';
const spacing = Number(params.get('spacing') || 0.66);
const height = Number(params.get('h') || 1.0);

const renderer = new THREE.WebGLRenderer({ antialias: true, preserveDrawingBuffer: true });
renderer.setPixelRatio(1);
renderer.setSize(window.innerWidth, window.innerHeight);
renderer.outputColorSpace = THREE.SRGBColorSpace;
renderer.toneMapping = THREE.ACESFilmicToneMapping;
renderer.toneMappingExposure = 1.15;
renderer.shadowMap.enabled = true;
document.body.appendChild(renderer.domElement);

const scene = new THREE.Scene();
scene.background = new THREE.Color('#20242b');
scene.add(new THREE.HemisphereLight('#dfe8ff', '#3a2a1c', 1.5));
const sun = new THREE.DirectionalLight('#ffe4bd', 3.0);
sun.position.set(4, 7, 6);
sun.castShadow = true;
scene.add(sun);
const rim = new THREE.DirectionalLight('#8fb4ff', 1.2);
rim.position.set(-5, 4, -5);
scene.add(rim);

const ground = new THREE.Mesh(new THREE.PlaneGeometry(60, 30), new THREE.MeshStandardMaterial({ color: '#3a3d42', roughness: 0.95 }));
ground.rotation.x = -Math.PI / 2;
ground.receiveShadow = true;
scene.add(ground);
// Reference grid: the +Z line (front) is tinted so facing is readable.
const grid = new THREE.GridHelper(60, 120, 0x667788, 0x445055);
(grid.material as THREE.Material).opacity = 0.35;
(grid.material as THREE.Material).transparent = true;
grid.position.y = 0.002;
scene.add(grid);

const loader = new GLTFLoader();
loader.setMeshoptDecoder(MeshoptDecoder);
loader.load(
  modelUrl,
  (gltf) => {
    const clips = gltf.animations;
    const samples: { clip: THREE.AnimationClip; t: number }[] = [];
    for (const part of spec.split(';')) {
      const [clipKey, a, b, n] = part.split(':');
      const clip = clips.find((c) => c.name === clipKey) || clips.find((c) => c.name.toLowerCase().includes(clipKey.toLowerCase())) || clips[Number(clipKey) || 0];
      if (!clip) continue;
      const start = Number(a ?? 0), end = Number(b ?? clip.duration), steps = Math.max(1, Number(n ?? 4));
      for (let i = 0; i < steps; i++) {
        const t = steps === 1 ? start : start + ((end - start) * i) / (steps - 1);
        samples.push({ clip, t });
      }
    }
    const mixers: THREE.AnimationMixer[] = [];
    const actions: THREE.AnimationAction[] = [];
    const cols = samples.length;
    const totalW = (cols - 1) * spacing;
    samples.forEach((s, i) => {
      const root = cloneSkeleton(gltf.scene) as THREE.Group;
      root.traverse((obj) => {
        const mesh = obj as THREE.Mesh;
        if (mesh.isMesh) { mesh.castShadow = true; mesh.receiveShadow = true; mesh.frustumCulled = false; }
      });
      // Normalise to the requested height, bottom at y=0, like the game does.
      const b0 = new THREE.Box3().setFromObject(root);
      const sz = b0.getSize(new THREE.Vector3());
      const k = height / Math.max(1e-4, sz.y);
      const holder = new THREE.Group();
      holder.add(root);
      holder.scale.setScalar(k);
      // Side view looks along +X, so lay the row out along Z to keep every sample in profile.
      const offset = i * spacing - totalW / 2;
      holder.position.set(view === 'side' ? 0 : offset, 0, view === 'side' ? offset : 0);
      root.position.y -= b0.min.y;
      scene.add(holder);
      const mixer = new THREE.AnimationMixer(root);
      const action = mixer.clipAction(s.clip);
      action.play();
      mixer.setTime(s.t);
      mixers.push(mixer);
      actions.push(action);
    });

    // Camera framing.
    const aspect = window.innerWidth / window.innerHeight;
    const fov = 26;
    const camera = new THREE.PerspectiveCamera(fov, aspect, 0.01, 200);
    const halfW = totalW / 2 + 0.5;
    const tanHalf = Math.tan((fov * Math.PI) / 360);
    const distH = halfW / (tanHalf * aspect);
    const distV = (height * 0.78) / tanHalf;
    const dist = Math.max(distH, distV);
    const look = new THREE.Vector3(0, height * 0.5, 0);
    const dirs: Record<string, [number, number]> = {
      front: [0, 0.14], back: [Math.PI, 0.14], side: [Math.PI / 2, 0.14], q: [0.62, 0.24], qb: [Math.PI - 0.62, 0.24],
    };
    const [yaw, pitch] = dirs[view] || dirs.front;
    camera.position.set(Math.sin(yaw) * Math.cos(pitch) * dist, look.y + Math.sin(pitch) * dist, Math.cos(yaw) * Math.cos(pitch) * dist);
    camera.lookAt(look);

    window.__setAnim = (index: number, t: number) => {
      const s = samples[index];
      if (!s || !mixers[index]) return;
      actions[index].reset();
      actions[index].play();
      mixers[index].setTime(t);
      renderer.render(scene, camera);
    };
    renderer.render(scene, camera);
    window.__ANIM_INFO = {
      clips: clips.map((c) => ({ name: c.name, duration: +c.duration.toFixed(3), tracks: c.tracks.length })),
      samples: samples.map((s) => ({ clip: s.clip.name, t: +s.t.toFixed(3) })),
    };
    window.__ANIM_READY = true;
  },
  undefined,
  (err) => {
    window.__ANIM_ERROR = String((err && (err as Error).message) || err);
  },
);
