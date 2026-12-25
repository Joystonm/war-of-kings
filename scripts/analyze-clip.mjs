// Headless animation probe for rigged Tripo GLBs.
// Loads a GLB with GLTFLoader (textures stripped, meshopt decoded) and prints per-clip:
// duration, track count, hips translation range (to detect root motion and which local axis it moves along).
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

const files = process.argv.slice(2);
for (const file of files) {
  try {
    const raw = fs.readFileSync(file);
    const clean = stripTextures(raw);
    const loader = new GLTFLoader();
    loader.setMeshoptDecoder(MeshoptDecoder);
    const ab = clean.buffer.slice(clean.byteOffset, clean.byteOffset + clean.byteLength);
    const gltf = await new Promise((resolve, reject) => loader.parse(ab, '', resolve, reject));
    gltf.scene.updateMatrixWorld(true);
    const clips = gltf.animations || [];
    const out = { file: file.split(/[\\/]/).slice(-2).join('/'), bytes: raw.length, clips: [] };
    let skinned = 0;
    const bones = [];
    gltf.scene.traverse((o) => { if (o.isSkinnedMesh) skinned++; if (o.isBone) bones.push(o.name); });
    out.skinnedMeshes = skinned;
    out.bones = bones.length;
    out.boneSample = bones.slice(0, 6);
    for (const clip of clips) {
      const info = { name: clip.name, duration: +clip.duration.toFixed(3), tracks: clip.tracks.length, kinds: {} };
      for (const tr of clip.tracks) {
        const kind = tr.name.split('.').pop();
        info.kinds[kind] = (info.kinds[kind] || 0) + 1;
      }
      // hips translation
      const hipsPos = clip.tracks.find((t) => /hips\.position$/i.test(t.name));
      const hipsRot = clip.tracks.find((t) => /hips\.quaternion$/i.test(t.name));
      if (hipsPos) {
        const v = hipsPos.values;
        const n = v.length / 3;
        let min = [Infinity, Infinity, Infinity], max = [-Infinity, -Infinity, -Infinity];
        for (let i = 0; i < n; i++) for (let k = 0; k < 3; k++) { min[k] = Math.min(min[k], v[i * 3 + k]); max[k] = Math.max(max[k], v[i * 3 + k]); }
        const first = [v[0], v[1], v[2]], last = [v[(n - 1) * 3], v[(n - 1) * 3 + 1], v[(n - 1) * 3 + 2]];
        info.hipsPos = {
          track: hipsPos.name, keys: n,
          first: first.map((x) => +x.toFixed(3)), last: last.map((x) => +x.toFixed(3)),
          min: min.map((x) => +x.toFixed(3)), max: max.map((x) => +x.toFixed(3)),
          delta: last.map((x, k) => +(x - first[k]).toFixed(3)),
          range: max.map((x, k) => +(x - min[k]).toFixed(3)),
        };
      }
      if (hipsRot) info.hipsRotTrack = hipsRot.name;
      // which top-level tracks exist
      info.posTracks = clip.tracks.filter((t) => t.name.endsWith('.position')).map((t) => t.name);
      out.clips.push(info);
    }
    // skeleton root info: first bone parent chain
    const root = gltf.scene.getObjectByName(bones[0]);
    if (root) {
      const chain = [];
      let p = root.parent;
      while (p && p !== gltf.scene) { chain.push(`${p.name}${p.isBone ? '(bone)' : ''}`); p = p.parent; }
      out.rootChain = chain;
      out.rootBoneRestPos = root.position.toArray().map((x) => +x.toFixed(3));
    }
    console.log(JSON.stringify(out));
  } catch (e) {
    console.log(JSON.stringify({ file, error: String((e && e.stack) || e) }));
  }
}
