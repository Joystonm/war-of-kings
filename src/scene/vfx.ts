import * as THREE from 'three';
import type { EffectKind } from '../game/sequence.ts';
import { getGlowTexture, getSlashTexture } from './textures.ts';
import { timeControl } from './timeControl.ts';

interface Particle {
  x: number;
  y: number;
  z: number;
  vx: number;
  vy: number;
  vz: number;
  life: number;
  maxLife: number;
  size: number;
  r: number;
  g: number;
  b: number;
  gravity: number;
  drag: number;
  grow: number;
}

class ParticlePool {
  readonly points: THREE.Points;
  private readonly capacity: number;
  private readonly list: Particle[] = [];
  private readonly positions: Float32Array;
  private readonly colors: Float32Array;
  private readonly sizes: Float32Array;
  private readonly alphas: Float32Array;
  private readonly geometry: THREE.BufferGeometry;

  constructor(capacity: number, texture: THREE.Texture, blending: THREE.Blending) {
    this.capacity = capacity;
    this.positions = new Float32Array(capacity * 3);
    this.colors = new Float32Array(capacity * 3);
    this.sizes = new Float32Array(capacity);
    this.alphas = new Float32Array(capacity);
    this.geometry = new THREE.BufferGeometry();
    this.geometry.setAttribute('position', new THREE.BufferAttribute(this.positions, 3));
    this.geometry.setAttribute('aColor', new THREE.BufferAttribute(this.colors, 3));
    this.geometry.setAttribute('aSize', new THREE.BufferAttribute(this.sizes, 1));
    this.geometry.setAttribute('aAlpha', new THREE.BufferAttribute(this.alphas, 1));
    this.geometry.setDrawRange(0, 0);
    const material = new THREE.ShaderMaterial({
      uniforms: { map: { value: texture } },
      vertexShader: /* glsl */ `
        attribute float aSize;
        attribute float aAlpha;
        attribute vec3 aColor;
        varying float vAlpha;
        varying vec3 vColor;
        void main() {
          vAlpha = aAlpha;
          vColor = aColor;
          vec4 mv = modelViewMatrix * vec4(position, 1.0);
          gl_PointSize = aSize * (420.0 / max(0.1, -mv.z));
          gl_Position = projectionMatrix * mv;
        }
      `,
      fragmentShader: /* glsl */ `
        uniform sampler2D map;
        varying float vAlpha;
        varying vec3 vColor;
        void main() {
          vec4 tex = texture2D(map, gl_PointCoord);
          float a = tex.a * vAlpha;
          if (a < 0.012) discard;
          gl_FragColor = vec4(vColor * tex.rgb, a);
        }
      `,
      transparent: true,
      depthWrite: false,
      blending,
    });
    this.points = new THREE.Points(this.geometry, material);
    this.points.frustumCulled = false;
    this.points.renderOrder = 20;
  }

  emit(p: Particle) {
    if (this.list.length >= this.capacity) {
      // Recycle the oldest particle so bursts never stall.
      this.list.shift();
    }
    this.list.push(p);
  }

  update(dt: number) {
    const list = this.list;
    for (let i = list.length - 1; i >= 0; i--) {
      const p = list[i];
      p.life += dt;
      if (p.life >= p.maxLife) {
        list[i] = list[list.length - 1];
        list.pop();
        continue;
      }
      const damping = Math.max(0, 1 - p.drag * dt);
      p.vx *= damping;
      p.vz *= damping;
      p.vy = p.vy * damping + p.gravity * dt;
      p.x += p.vx * dt;
      p.y += p.vy * dt;
      p.z += p.vz * dt;
      if (p.y < 0.02 && p.gravity < 0) {
        p.y = 0.02;
        p.vy = Math.abs(p.vy) * 0.28;
        p.vx *= 0.7;
        p.vz *= 0.7;
      }
      p.size += p.grow * dt;
    }
    const n = Math.min(list.length, this.capacity);
    for (let i = 0; i < n; i++) {
      const p = list[i];
      const k = p.life / p.maxLife;
      const fade = k < 0.12 ? k / 0.12 : 1 - (k - 0.12) / 0.88;
      this.positions[i * 3] = p.x;
      this.positions[i * 3 + 1] = p.y;
      this.positions[i * 3 + 2] = p.z;
      this.colors[i * 3] = p.r;
      this.colors[i * 3 + 1] = p.g;
      this.colors[i * 3 + 2] = p.b;
      this.sizes[i] = Math.max(0.01, p.size);
      this.alphas[i] = Math.max(0, Math.min(1, fade));
    }
    this.geometry.setDrawRange(0, n);
    (this.geometry.getAttribute('position') as THREE.BufferAttribute).needsUpdate = true;
    (this.geometry.getAttribute('aColor') as THREE.BufferAttribute).needsUpdate = true;
    (this.geometry.getAttribute('aSize') as THREE.BufferAttribute).needsUpdate = true;
    (this.geometry.getAttribute('aAlpha') as THREE.BufferAttribute).needsUpdate = true;
  }
}

interface RingFx {
  mesh: THREE.Mesh;
  material: THREE.MeshBasicMaterial;
  active: boolean;
  t: number;
  dur: number;
  startR: number;
  endR: number;
  opacity: number;
  delay: number;
}

interface SpriteFx {
  sprite: THREE.Sprite;
  material: THREE.SpriteMaterial;
  active: boolean;
  t: number;
  dur: number;
  startScale: number;
  endScale: number;
  opacity: number;
  spin: number;
  rise: number;
  delay: number;
}

interface ColumnFx {
  mesh: THREE.Mesh;
  material: THREE.MeshBasicMaterial;
  active: boolean;
  t: number;
  dur: number;
  opacity: number;
  radius: number;
}

interface LightFx {
  light: THREE.PointLight;
  active: boolean;
  t: number;
  dur: number;
  peak: number;
}

const rnd = (a: number, b: number) => a + Math.random() * (b - a);

/** Pooled, allocation-free battlefield effects driven by BattleDirector cues. */
export class VfxSystem {
  readonly group = new THREE.Group();
  private readonly sparks = new ParticlePool(520, getGlowTexture('spark'), THREE.AdditiveBlending);
  private readonly dust = new ParticlePool(360, getGlowTexture('soft'), THREE.NormalBlending);
  private readonly rings: RingFx[] = [];
  private readonly sprites: SpriteFx[] = [];
  private readonly columns: ColumnFx[] = [];
  private readonly lights: LightFx[] = [];

  constructor() {
    this.group.name = 'vfx';
    this.group.add(this.sparks.points, this.dust.points);

    const ringGeo = new THREE.RingGeometry(0.84, 1.0, 56);
    ringGeo.rotateX(-Math.PI / 2);
    for (let i = 0; i < 14; i++) {
      const material = new THREE.MeshBasicMaterial({
        color: 0xffffff,
        transparent: true,
        opacity: 0,
        depthWrite: false,
        blending: THREE.AdditiveBlending,
        side: THREE.DoubleSide,
        toneMapped: false,
      });
      const mesh = new THREE.Mesh(ringGeo, material);
      mesh.visible = false;
      mesh.renderOrder = 15;
      this.group.add(mesh);
      this.rings.push({ mesh, material, active: false, t: 0, dur: 1, startR: 0.2, endR: 1, opacity: 1, delay: 0 });
    }

    const flashTex = getGlowTexture('flash');
    const slashTex = getSlashTexture();
    for (let i = 0; i < 14; i++) {
      const material = new THREE.SpriteMaterial({
        map: flashTex,
        color: 0xffffff,
        transparent: true,
        opacity: 0,
        depthWrite: false,
        blending: THREE.AdditiveBlending,
        toneMapped: false,
      });
      const sprite = new THREE.Sprite(material);
      sprite.visible = false;
      sprite.renderOrder = 18;
      this.group.add(sprite);
      this.sprites.push({ sprite, material, active: false, t: 0, dur: 0.3, startScale: 0.5, endScale: 1.5, opacity: 1, spin: 0, rise: 0, delay: 0 });
    }
    // Two sprites are permanently reserved for the blade-slash crescent.
    void slashTex;

    const colGeo = new THREE.CylinderGeometry(0.72, 1.0, 1, 28, 1, true);
    colGeo.translate(0, 0.5, 0);
    for (let i = 0; i < 4; i++) {
      const material = new THREE.MeshBasicMaterial({
        color: 0xffffff,
        transparent: true,
        opacity: 0,
        depthWrite: false,
        blending: THREE.AdditiveBlending,
        side: THREE.DoubleSide,
        toneMapped: false,
      });
      const mesh = new THREE.Mesh(colGeo, material);
      mesh.visible = false;
      mesh.renderOrder = 14;
      this.group.add(mesh);
      this.columns.push({ mesh, material, active: false, t: 0, dur: 1, opacity: 1, radius: 1 });
    }

    for (let i = 0; i < 3; i++) {
      const light = new THREE.PointLight(0xffc070, 0, 9, 1.8);
      this.group.add(light);
      this.lights.push({ light, active: false, t: 0, dur: 0.4, peak: 0 });
    }
  }

  private spawnRing(x: number, z: number, color: number, startR: number, endR: number, dur: number, opacity = 1, delay = 0, y = 0.04) {
    const fx = this.rings.find((r) => !r.active);
    if (!fx) return;
    fx.active = true;
    fx.t = 0;
    fx.dur = dur;
    fx.startR = startR;
    fx.endR = endR;
    fx.opacity = opacity;
    fx.delay = delay;
    fx.mesh.position.set(x, y, z);
    fx.material.color.setHex(color);
    fx.mesh.visible = delay <= 0;
  }

  private spawnSprite(
    x: number,
    y: number,
    z: number,
    color: number,
    startScale: number,
    endScale: number,
    dur: number,
    opts: { opacity?: number; spin?: number; rise?: number; delay?: number; slash?: boolean } = {},
  ) {
    const fx = this.sprites.find((s) => !s.active);
    if (!fx) return;
    fx.active = true;
    fx.t = 0;
    fx.dur = dur;
    fx.startScale = startScale;
    fx.endScale = endScale;
    fx.opacity = opts.opacity ?? 1;
    fx.spin = opts.spin ?? 0;
    fx.rise = opts.rise ?? 0;
    fx.delay = opts.delay ?? 0;
    fx.sprite.position.set(x, y, z);
    fx.material.color.setHex(color);
    fx.material.map = opts.slash ? getSlashTexture() : getGlowTexture('flash');
    fx.material.rotation = opts.slash ? rnd(-0.7, 0.7) : 0;
    fx.sprite.visible = fx.delay <= 0;
  }

  private spawnColumn(x: number, z: number, color: number, radius: number, height: number, dur: number, opacity = 0.85) {
    const fx = this.columns.find((c) => !c.active);
    if (!fx) return;
    fx.active = true;
    fx.t = 0;
    fx.dur = dur;
    fx.opacity = opacity;
    fx.radius = radius;
    fx.mesh.position.set(x, 0.02, z);
    fx.mesh.scale.set(radius, height, radius);
    fx.material.color.setHex(color);
    fx.mesh.visible = true;
  }

  private flashLight(x: number, z: number, color: number, peak: number, dur: number) {
    const fx = this.lights.find((l) => !l.active);
    if (!fx) return;
    fx.active = true;
    fx.t = 0;
    fx.dur = dur;
    fx.peak = peak;
    fx.light.position.set(x, 1.5, z);
    fx.light.color.setHex(color);
    fx.light.intensity = peak;
  }

  private emitSparkBurst(x: number, y: number, z: number, count: number, opts: { color: [number, number, number]; speed: [number, number]; life: [number, number]; up?: number; size?: number; gravity?: number }) {
    for (let i = 0; i < count; i++) {
      const a = Math.random() * Math.PI * 2;
      const s = rnd(opts.speed[0], opts.speed[1]);
      const up = opts.up ?? 1;
      this.sparks.emit({
        x: x + rnd(-0.08, 0.08),
        y: y + rnd(-0.05, 0.1),
        z: z + rnd(-0.08, 0.08),
        vx: Math.cos(a) * s * (0.4 + 0.6 * Math.random()),
        vy: rnd(0.3, 1) * s * up,
        vz: Math.sin(a) * s * (0.4 + 0.6 * Math.random()),
        life: 0,
        maxLife: rnd(opts.life[0], opts.life[1]),
        size: (opts.size ?? 0.13) * rnd(0.6, 1.35),
        r: opts.color[0] * rnd(0.85, 1.1),
        g: opts.color[1] * rnd(0.8, 1.05),
        b: opts.color[2] * rnd(0.7, 1.0),
        gravity: opts.gravity ?? -9.5,
        drag: 0.9,
        grow: -0.05,
      });
    }
  }

  private emitDustBurst(x: number, z: number, count: number, spread: number, speed: number, size = 0.55, tint: [number, number, number] = [0.52, 0.46, 0.38]) {
    for (let i = 0; i < count; i++) {
      const a = Math.random() * Math.PI * 2;
      const s = rnd(speed * 0.3, speed);
      const shade = rnd(0.75, 1.1);
      this.dust.emit({
        x: x + rnd(-spread, spread) * 0.4,
        y: rnd(0.05, 0.25),
        z: z + rnd(-spread, spread) * 0.4,
        vx: Math.cos(a) * s,
        vy: rnd(0.15, 0.65) * speed,
        vz: Math.sin(a) * s,
        life: 0,
        maxLife: rnd(0.7, 1.5),
        size: size * rnd(0.6, 1.2),
        r: tint[0] * shade,
        g: tint[1] * shade,
        b: tint[2] * shade,
        gravity: 0.25,
        drag: 1.6,
        grow: 0.45,
      });
    }
  }

  /** Entry point used by BattleDirector for every sequence cue. */
  spawn(kind: EffectKind, position: [number, number], intensity = 1) {
    const [x, z] = position;
    const k = Math.max(0.4, Math.min(1.6, intensity));
    switch (kind) {
      case 'sparks': {
        this.emitSparkBurst(x, 0.85, z, Math.round(22 * k), { color: [1.0, 0.72, 0.32], speed: [1.8, 5.2], life: [0.3, 0.75] });
        this.spawnSprite(x, 0.9, z, 0xffd08a, 0.4, 1.3 * k, 0.16, { opacity: 0.9 });
        this.flashLight(x, z, 0xffb060, 6 * k, 0.2);
        break;
      }
      case 'clash': {
        // A blocked blow: a sharp flash, a tight ring and a spray of sparks.
        this.spawnSprite(x, 0.95, z, 0xfff4da, 0.5, 1.9 * k, 0.18, { opacity: 1 });
        this.spawnRing(x, z, 0xffe0a8, 0.15, 1.0 * k, 0.32, 0.8, 0, 0.05);
        this.emitSparkBurst(x, 0.95, z, Math.round(18 * k), { color: [1.0, 0.82, 0.5], speed: [2.2, 5.6], life: [0.25, 0.6] });
        this.flashLight(x, z, 0xffd9a0, 7 * k, 0.22);
        break;
      }
      case 'slash': {
        this.spawnSprite(x, 1.02, z, 0xfff2d6, 1.1 * k, 2.0 * k, 0.22, { opacity: 0.95, slash: true });
        this.spawnSprite(x, 1.0, z, 0xffc27a, 0.5, 1.6 * k, 0.2, { opacity: 0.6 });
        this.emitSparkBurst(x, 0.95, z, Math.round(10 * k), { color: [1.0, 0.85, 0.6], speed: [1.5, 4.0], life: [0.25, 0.55], size: 0.1 });
        break;
      }
      case 'holy': {
        this.spawnColumn(x, z, 0xffe6a8, 0.55, 3.4, 0.75, 0.7);
        this.spawnRing(x, z, 0xffe2a0, 0.3, 2.3 * k, 0.65, 0.95);
        this.spawnSprite(x, 0.95, z, 0xfff3cf, 0.6, 2.1 * k, 0.4, { opacity: 1 });
        this.emitSparkBurst(x, 0.9, z, Math.round(26 * k), { color: [1.0, 0.9, 0.62], speed: [1.2, 4.2], life: [0.4, 0.9], up: 1.3, size: 0.14, gravity: -3.5 });
        this.flashLight(x, z, 0xffe2a0, 10 * k, 0.5);
        break;
      }
      case 'shockwave': {
        this.spawnRing(x, z, 0xffd9a0, 0.25, 2.9 * k, 0.5, 0.95);
        this.spawnRing(x, z, 0xff9a5a, 0.15, 1.9 * k, 0.42, 0.7, 0.05);
        this.emitDustBurst(x, z, Math.round(14 * k), 0.5, 2.2, 0.6);
        this.emitSparkBurst(x, 0.3, z, Math.round(14 * k), { color: [1.0, 0.8, 0.5], speed: [2.0, 5.0], life: [0.3, 0.7] });
        this.flashLight(x, z, 0xffc890, 8 * k, 0.3);
        break;
      }
      case 'dust': {
        this.emitDustBurst(x, z, Math.round(12 * k), 0.45, 1.5, 0.55);
        this.spawnRing(x, z, 0xb8a488, 0.2, 1.1 * k, 0.55, 0.4, 0, 0.03);
        break;
      }
      case 'hoof': {
        this.emitDustBurst(x, z, 7, 0.25, 1.0, 0.42);
        break;
      }
      case 'royal': {
        this.spawnRing(x, z, 0xffd27a, 0.4, 4.6, 1.05, 1);
        this.spawnRing(x, z, 0xff5a3c, 0.3, 3.4, 0.9, 0.85, 0.1);
        this.spawnRing(x, z, 0xffe9b8, 0.2, 2.2, 0.7, 0.9, 0.22);
        this.spawnColumn(x, z, 0xffcf80, 1.1, 6.5, 1.25, 0.6);
        this.spawnSprite(x, 0.9, z, 0xffe6b0, 0.8, 3.6, 0.7, { opacity: 1 });
        this.emitSparkBurst(x, 0.5, z, 46, { color: [1.0, 0.78, 0.42], speed: [1.6, 6.0], life: [0.5, 1.3], up: 1.5, size: 0.16, gravity: -5 });
        this.emitDustBurst(x, z, 20, 0.9, 2.6, 0.8);
        this.flashLight(x, z, 0xffb060, 16, 0.9);
        break;
      }
      case 'promote': {
        this.spawnColumn(x, z, 0xffe08a, 0.5, 4.2, 1.0, 0.8);
        this.spawnRing(x, z, 0xffe08a, 0.2, 1.8, 0.7, 0.95);
        this.spawnRing(x, z, 0xfff4d0, 0.1, 1.2, 0.55, 0.8, 0.15);
        this.spawnSprite(x, 0.9, z, 0xfff0c0, 0.5, 2.2, 0.5, { opacity: 1 });
        this.emitSparkBurst(x, 0.5, z, 34, { color: [1.0, 0.88, 0.55], speed: [0.8, 2.4], life: [0.6, 1.2], up: 2.6, size: 0.13, gravity: 1.2 });
        this.flashLight(x, z, 0xffe08a, 11, 0.8);
        break;
      }
      case 'check': {
        this.spawnRing(x, z, 0xff5a40, 0.3, 1.35, 0.75, 0.9);
        this.spawnRing(x, z, 0xff8a60, 0.2, 1.0, 0.6, 0.8, 0.12);
        this.spawnSprite(x, 0.8, z, 0xff6a4a, 0.4, 1.8, 0.45, { opacity: 0.9 });
        this.flashLight(x, z, 0xff5030, 8, 0.5);
        break;
      }
      default:
        break;
    }
  }

  update(dt: number) {
    const step = Math.min(dt, 0.25) * timeControl.scale;
    this.sparks.update(step);
    this.dust.update(step);

    for (const fx of this.rings) {
      if (!fx.active) continue;
      fx.t += step;
      const local = fx.t - fx.delay;
      if (local < 0) continue;
      fx.mesh.visible = true;
      const k = Math.min(1, local / fx.dur);
      const eased = 1 - Math.pow(1 - k, 3);
      const r = fx.startR + (fx.endR - fx.startR) * eased;
      fx.mesh.scale.set(r, 1, r);
      fx.material.opacity = fx.opacity * (1 - k) * (1 - k);
      if (k >= 1) {
        fx.active = false;
        fx.mesh.visible = false;
      }
    }

    for (const fx of this.sprites) {
      if (!fx.active) continue;
      fx.t += step;
      const local = fx.t - fx.delay;
      if (local < 0) continue;
      fx.sprite.visible = true;
      const k = Math.min(1, local / fx.dur);
      const eased = 1 - Math.pow(1 - k, 2);
      const s = fx.startScale + (fx.endScale - fx.startScale) * eased;
      fx.sprite.scale.set(s, s, 1);
      fx.sprite.position.y += fx.rise * step;
      fx.material.rotation += fx.spin * step;
      fx.material.opacity = fx.opacity * (1 - k) * (1 - k * 0.5);
      if (k >= 1) {
        fx.active = false;
        fx.sprite.visible = false;
      }
    }

    for (const fx of this.columns) {
      if (!fx.active) continue;
      fx.t += step;
      const k = Math.min(1, fx.t / fx.dur);
      const grow = 1 - Math.pow(1 - Math.min(1, k * 3), 2);
      fx.mesh.scale.x = fx.radius * (0.6 + 0.4 * grow) * (1 - 0.35 * k);
      fx.mesh.scale.z = fx.mesh.scale.x;
      fx.material.opacity = fx.opacity * Math.sin(Math.PI * Math.min(1, k * 1.05)) * (1 - k * 0.35);
      if (k >= 1) {
        fx.active = false;
        fx.mesh.visible = false;
      }
    }

    for (const fx of this.lights) {
      if (!fx.active) continue;
      fx.t += step;
      const k = Math.min(1, fx.t / fx.dur);
      fx.light.intensity = fx.peak * (1 - k) * (1 - k);
      if (k >= 1) {
        fx.active = false;
        fx.light.intensity = 0;
      }
    }
  }
}

let activeSystem: VfxSystem | null = null;

export const vfx = {
  attach(system: VfxSystem) {
    activeSystem = system;
  },
  detach(system: VfxSystem) {
    if (activeSystem === system) activeSystem = null;
  },
  spawn(kind: EffectKind, position: [number, number], intensity = 1) {
    activeSystem?.spawn(kind, position, intensity);
  },
  clear() {
    activeSystem = null;
  },
};
