// Prints a compact structural summary of a GLB (no dependencies): meshes, materials, textures, skins, animations, bounds.
import fs from 'node:fs';
for (const file of process.argv.slice(2)) {
  const buf = fs.readFileSync(file);
  const magic = buf.toString('ascii', 0, 4);
  const version = buf.readUInt32LE(4);
  const jsonLen = buf.readUInt32LE(12);
  const json = JSON.parse(buf.toString('utf8', 20, 20 + jsonLen));
  const ext = json.extensionsUsed || [];
  let min = [Infinity, Infinity, Infinity], max = [-Infinity, -Infinity, -Infinity], tris = 0, verts = 0;
  for (const mesh of json.meshes || []) {
    for (const prim of mesh.primitives) {
      const pos = json.accessors[prim.attributes.POSITION];
      if (pos.min) min = min.map((v, i) => Math.min(v, pos.min[i]));
      if (pos.max) max = max.map((v, i) => Math.max(v, pos.max[i]));
      verts += pos.count;
      tris += prim.indices !== undefined ? json.accessors[prim.indices].count / 3 : pos.count / 3;
    }
  }
  const size = max.map((v, i) => +(v - min[i]).toFixed(3));
  const animInfo = (json.animations || []).map((a) => {
    let dur = 0;
    const targets = new Set();
    for (const ch of a.channels || []) {
      targets.add(ch.target.node);
      const s = a.samplers[ch.sampler];
      const acc = json.accessors[s.input];
      if (acc && acc.max) dur = Math.max(dur, acc.max[0]);
    }
    const rootTargets = [...targets].filter((n) => (json.nodes[n]?.name || '').toLowerCase().includes('root'));
    return { name: a.name || '(unnamed)', channels: (a.channels || []).length, nodes: targets.size, duration: +dur.toFixed(3), rootTargets: rootTargets.map((n) => json.nodes[n].name) };
  });
  const boneNames = json.skins?.[0] ? json.skins[0].joints.map((j) => json.nodes[j].name) : [];
  console.log(JSON.stringify({
    file, bytes: buf.length, magic, version,
    nodes: (json.nodes || []).length, meshes: (json.meshes || []).length,
    materials: (json.materials || []).map((m) => m.name || '(unnamed)'),
    images: (json.images || []).length, textures: (json.textures || []).length,
    skins: (json.skins || []).length, animations: animInfo,
    joints: boneNames.length, jointNames: boneNames.slice(0, 8).concat(boneNames.length > 8 ? ['…'] : []),
    triangles: Math.round(tris), vertices: verts,
    bboxMin: min.map((v) => +v.toFixed(3)), bboxMax: max.map((v) => +v.toFixed(3)), bboxSize: size,
    extensionsUsed: ext,
  }));
}
