// Numeric pose probe for rigged Tripo GLBs (dev tool).
// Loads a GLB headless (textures stripped, meshopt decoded), poses a skeleton at sampled
// clip times and prints world-space positions of key bones (root space: model local, +X is
// the humanoid's authored forward). Used to pick clip sub-ranges and beat timings.
//   node scripts/probe-clip.mjs <file.glb> <clipSubstring> <t0,t1,...> [boneFilter]
import fs from 'node:fs';
import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { MeshoptDecoder } from 'three/examples/jsm/libs/meshopt_decoder.module.js';

function stripTextures(buf) {
  const jsonLen = buf.readUInt32LE(12);
  const json = JSON.parse(buf.toString('utf8', 20, 20 + jsonLen));
  delete json.images;
  delete json.textures;
  delete json.samplers;
  for (const m of json.materials || []) {
    if (m.pbrMetallicRoughness) {
      delete m.pbrMetallicRoughness.baseColorTexture;
      delete m.pbrMetallicRoughness.metallicRoughnessTexture;
    }
    delete m.normalTexture;
    delete m.occlusionTexture;
    delete m.emissiveTexture;
  }
  const rest = buf.subarray(20 + jsonLen);
  let jsonBuf = Buffer.from(JSON.stringify(json), 'utf8');
  const pad = (4 - (jsonBuf.length % 4)) % 4;
  if (pad) jsonBuf = Buffer.concat([jsonBuf, Buffer.alloc(pad, 0x20)]);
  const header = Buffer.alloc(12);
  header.write('glTF', 0, 'ascii');
  header.writeUInt32LE(2, 4);
  header.writeUInt32LE(12 + 8 + jsonBuf.length + rest.length, 8);
  const jsonHeader = Buffer.alloc(8);
  jsonHeader.writeUInt32LE(jsonBuf.length, 0);
  jsonHeader.writeUInt32LE(0x4e4f534a, 4);
  return Buffer.concat([header, jsonHeader, jsonBuf, rest]);
}

const [file, clipKey = '0', timesArg = '0', boneFilter = 'Head,Hips,RightHand,LeftHand,RightFoot,LeftFoot'] = process.argv.slice(2);
const times = timesArg.split(',').map(Number);
const filter = boneFilter.split(',');
const raw = fs.readFileSync(file);
const clean = stripTextures(raw);
const loader = new GLTFLoader();
loader.setMeshoptDecoder(MeshoptDecoder);
const ab = clean.buffer.slice(clean.byteOffset, clean.byteOffset + clean.byteLength);
const gltf = await new Promise((resolve, reject) => loader.parse(ab, '', resolve, reject));
const clip = gltf.animations.find((c) => c.name === clipKey) || gltf.animations.find((c) => c.name.toLowerCase().includes(clipKey.toLowerCase())) || gltf.animations[Number(clipKey) || 0];
if (!clip) { console.log(JSON.stringify({ error: 'clip not found', have: gltf.animations.map((c) => c.name) })); process.exit(1); }
const mixer = new THREE.AnimationMixer(gltf.scene);
const action = mixer.clipAction(clip);
action.play();
const bones = [];
gltf.scene.traverse((o) => { if (o.isBone) bones.push(o); });
const picked = bones.filter((b) => filter.some((f) => b.name.toLowerCase().includes(f.toLowerCase())));
const out = { file: file.split(/[\\/]/).slice(-1)[0], clip: clip.name, duration: +clip.duration.toFixed(3), bones: picked.map((b) => b.name), samples: [] };
const v = new THREE.Vector3();
for (const t of times) {
  mixer.setTime(t);
  gltf.scene.updateMatrixWorld(true);
  const row = { t: +t.toFixed(3) };
  for (const b of picked) {
    b.getWorldPosition(v);
    row[b.name.replace('mixamorig', '')] = v.toArray().map((n) => +n.toFixed(3));
  }
  out.samples.push(row);
}
console.log(JSON.stringify(out));
