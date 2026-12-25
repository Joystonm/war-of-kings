// Headless smoke test for src/scene/pieceAnimator.ts against the real exported GLBs.
// Rebuilds the exact game hierarchy (pivot yaw -> inner recentre -> template scale -> cloneSkeleton),
// drives PieceAnimator with AnimStates and reports world-space limb motion, proving that the
// sanitised track names bind through the wrapper root and that hands/legs actually move.
// Run: node --experimental-strip-types scripts/smoke-animator.mjs
import fs from 'node:fs';
import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { MeshoptDecoder } from 'three/examples/jsm/libs/meshopt_decoder.module.js';
import { clone as cloneSkeleton } from 'three/examples/jsm/utils/SkeletonUtils.js';
import { PieceAnimator } from '../src/scene/pieceAnimator.ts';
import { prepareClips } from '../src/scene/modelLoader.ts';

/** Per-axis range of the hips position track of the first clip matching `re`, or null. */
function hipsRange(clips, re) {
  const clip = clips.find((c) => re.test(c.name));
  if (!clip) return null;
  const track = clip.tracks.find((t) => /hips\.position$/i.test(t.name));
  if (!track) return null;
  const v = track.values;
  const n = v.length / 3;
  const mn = [Infinity, Infinity, Infinity];
  const mx = [-Infinity, -Infinity, -Infinity];
  for (let i = 0; i < n; i++) for (let k = 0; k < 3; k++) { mn[k] = Math.min(mn[k], v[i * 3 + k]); mx[k] = Math.max(mx[k], v[i * 3 + k]); }
  return mx.map((x, k) => +(x - mn[k]).toFixed(3));
}

const FILES = {
  pawn: 'public/assets/models/animated/pawn.glb',
  knight: 'public/assets/models/animated/knight.glb',
  bishop: 'public/assets/models/animated/bishop.glb',
  rook: 'public/assets/models/animated/rook.glb',
  queen: 'public/assets/models/animated/queen.glb',
  king: 'public/assets/models/animated/king.glb',
};
const YAW = { pawn: -Math.PI / 2, knight: 0, bishop: -Math.PI / 2, rook: -Math.PI / 2, queen: -Math.PI / 2, king: -Math.PI / 2 };
const LIMBS = {
  pawn: ['mixamorigLeftHandIndex1', 'mixamorigRightHandIndex1', 'mixamorigLeftFoot', 'mixamorigRightFoot', 'mixamorigHead'],
  knight: ['tripoSpine_6', 'tripoHead_3', 'tripo0_Left_Limb_3', 'tripo0_Right_Limb_3', 'tripo1_Left_Limb_3'],
};

function stripTextures(buf) {
  const jsonLen = buf.readUInt32LE(12);
  const json = JSON.parse(buf.toString('utf8', 20, 20 + jsonLen));
  delete json.images; delete json.textures; delete json.samplers;
  for (const m of json.materials || []) {
    if (m.pbrMetallicRoughness) { delete m.pbrMetallicRoughness.baseColorTexture; delete m.pbrMetallicRoughness.metallicRoughnessTexture; }
    delete m.normalTexture; delete m.occlusionTexture; delete m.emissiveTexture;
  }
  const rest = buf.subarray(20 + jsonLen);
  let jsonBuf = Buffer.from(JSON.stringify(json), 'utf8');
  const pad = (4 - (jsonBuf.length % 4)) % 4;
  if (pad) jsonBuf = Buffer.concat([jsonBuf, Buffer.alloc(pad, 0x20)]);
  const header = Buffer.alloc(12);
  header.write('glTF', 0, 'ascii'); header.writeUInt32LE(2, 4); header.writeUInt32LE(12 + 8 + jsonBuf.length + rest.length, 8);
  const jh = Buffer.alloc(8); jh.writeUInt32LE(jsonBuf.length, 0); jh.writeUInt32LE(0x4e4f534a, 4);
  return Buffer.concat([header, jh, jsonBuf, rest]);
}

function load(fkey) {
  const raw = fs.readFileSync(FILES[fkey]);
  const clean = stripTextures(raw);
  const loader = new GLTFLoader();
  loader.setMeshoptDecoder(MeshoptDecoder);
  const ab = clean.buffer.slice(clean.byteOffset, clean.byteOffset + clean.byteLength);
  return new Promise((res, rej) => loader.parse(ab, '', res, rej));
}

function worldPos(root, name) {
  const o = root.getObjectByName(name);
  if (!o) return null;
  root.updateMatrixWorld(true);
  const v = new THREE.Vector3();
  o.getWorldPosition(v);
  return v;
}

const rows = [];
for (const key of Object.keys(FILES)) {
  const gltf = await load(key);
  const model = gltf.scene;
  const pivot = new THREE.Group(); pivot.rotation.y = YAW[key]; pivot.add(model); pivot.updateMatrixWorld(true);
  const box = new THREE.Box3().setFromObject(pivot);
  const size = box.getSize(new THREE.Vector3()); const center = box.getCenter(new THREE.Vector3());
  const inner = new THREE.Group(); inner.add(pivot); inner.position.set(-center.x, -box.min.y, -center.z);
  const template = new THREE.Group(); template.add(inner); template.scale.setScalar(1 / Math.max(0.0001, size.y));
  template.updateMatrixWorld(true);
  const clone = cloneSkeleton(template);
  const holder = new THREE.Group(); holder.add(clone); // stands in for the piece's placement in the scene
  holder.updateMatrixWorld(true);

  const prepared = prepareClips(gltf.animations);
  const animator = new PieceAnimator(clone, prepared);
  const limbs = LIMBS[key] || LIMBS.pawn;
  const sample = (state) => { animator.apply(state); return limbs.map((n) => worldPos(holder, n)); };

  const states = {
    idleA: { role: 'idle', time: 0.0, loop: true, since: 1 },
    idleB: { role: 'idle', time: 3.0, loop: true, since: 1 },
    runA: { role: 'run', time: 0.1, loop: true, since: 1 },
    runB: { role: 'run', time: 0.45, loop: true, since: 1 },
    attackCoil: { role: 'attack', time: 1.4, loop: false, since: 1 },
    attackRaised: { role: 'attack', time: 1.72, loop: false, since: 1 },
    attackImpact: { role: 'attack', time: 2.2, loop: false, since: 1 },
    guard: { role: 'guard', time: 0.3, loop: false, since: 1 },
    hit: { role: 'hit', time: 0.4, loop: false, since: 1 },
    fallenA: { role: 'fall', time: 1.05, loop: false, since: 1 },
    fallenB: { role: 'fall', time: 2.05, loop: false, since: 1 },
    victory: { role: 'victory', time: 1.15, loop: false, since: 1 },
  };
  const out = {};
  for (const [label, st] of Object.entries(states)) {
    const p = sample(st);
    out[label] = Object.fromEntries(limbs.map((n, i) => [n, p[i] ? p[i].toArray().map((x) => +x.toFixed(3)) : null]));
  }
  // delta between two states per limb (world units, template height = 1)
  const dist = (a, b) => limbs.map((n) => {
    const pa = out[a][n], pb = out[b][n];
    return pa && pb ? +Math.hypot(pa[0] - pb[0], pa[1] - pb[1], pa[2] - pb[2]).toFixed(3) : null;
  });
  rows.push({
    piece: key,
    roles: animator.roles,
    rigidBody: animator.rigidBody,
    templateHeight: +size.y.toFixed(3),
    hipsRangeRaw: { run: hipsRange(gltf.animations, /^run/), fall: hipsRange(gltf.animations, /^fall/) },
    hipsRangePinned: { run: hipsRange(prepared, /^run/), fall: hipsRange(prepared, /^fall/) },
    moved: {
      idleSway: dist('idleA', 'idleB'),
      runStride: dist('runA', 'runB'),
      attackCoilToImpact: dist('attackCoil', 'attackImpact'),
      attackRaisedToImpact: dist('attackRaised', 'attackImpact'),
      guardVsHit: dist('guard', 'hit'),
      standToFallen: dist('fallenA', 'fallenB'),
      idleToVictory: dist('idleA', 'victory'),
    },
    limbs,
    label: animator.debugLabel,
  });
  animator.dispose();
}
for (const r of rows) console.log(JSON.stringify(r));
