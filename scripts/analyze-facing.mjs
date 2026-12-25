// Decides which way each Tripo3D piece model faces in its own local space.
// Strips textures so GLTFLoader can run headless in Node, decodes meshopt geometry,
// then measures where the "front" mass sits: for humanoids the face/chest/sword/visor
// and for the knight the horse's muzzle. Reports mean Z of the upper silhouette.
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

async function loadGeometry(file) {
  const raw = fs.readFileSync(file);
  const clean = stripTextures(raw);
  const loader = new GLTFLoader();
  loader.setMeshoptDecoder(MeshoptDecoder);
  const ab = clean.buffer.slice(clean.byteOffset, clean.byteOffset + clean.byteLength);
  const gltf = await new Promise((resolve, reject) => loader.parse(ab, '', resolve, reject));
  gltf.scene.updateMatrixWorld(true);
  const pts = [];
  const v = new THREE.Vector3();
  gltf.scene.traverse((o) => {
    if (!o.isMesh) return;
    const pos = o.geometry.attributes.position;
    for (let i = 0; i < pos.count; i += 3) {
      v.fromBufferAttribute(pos, i).applyMatrix4(o.matrixWorld);
      pts.push([v.x, v.y, v.z]);
    }
  });
  return pts;
}

const files = process.argv.slice(2);
for (const file of files) {
  try {
    const pts = await loadGeometry(file);
    let minY = Infinity, maxY = -Infinity, minX = Infinity, maxX = -Infinity, minZ = Infinity, maxZ = -Infinity;
    for (const [x, y, z] of pts) {
      minY = Math.min(minY, y); maxY = Math.max(maxY, y);
      minX = Math.min(minX, x); maxX = Math.max(maxX, x);
      minZ = Math.min(minZ, z); maxZ = Math.max(maxZ, z);
    }
    const h = maxY - minY;
    const cx = (minX + maxX) / 2;
    // Head region: top 18% of the model. Face/visor/muzzle protrudes forward there.
    let headSum = 0, headN = 0, headMinZ = Infinity, headMaxZ = -Infinity;
    // Torso band 40%-70%: chest/weapon hand protrusion.
    let midSum = 0, midN = 0;
    for (const [x, y, z] of pts) {
      const f = (y - minY) / h;
      if (f > 0.82) { headSum += z; headN++; headMinZ = Math.min(headMinZ, z); headMaxZ = Math.max(headMaxZ, z); }
      if (f > 0.4 && f < 0.7) { midSum += z; midN++; }
    }
    const headMean = headSum / headN, midMean = midSum / midN;
    console.log(JSON.stringify({
      file: file.split(/[\\/]/).slice(-2).join('/'),
      tris: pts.length,
      height: +(h).toFixed(3),
      centerX: +cx.toFixed(3),
      zRange: [+minZ.toFixed(3), +maxZ.toFixed(3)],
      headMeanZ: +headMean.toFixed(3),
      headZRange: [+headMinZ.toFixed(3), +headMaxZ.toFixed(3)],
      midMeanZ: +midMean.toFixed(3),
      verdict: headMean > 0.02 ? 'faces +Z (local)' : headMean < -0.02 ? 'faces -Z (local)' : 'ambiguous',
    }));
  } catch (e) {
    console.log(JSON.stringify({ file, error: String(e && e.message || e) }));
  }
}
