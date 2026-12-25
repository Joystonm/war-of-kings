import * as THREE from 'three';

/** Small deterministic PRNG so the stone always looks the same between reloads. */
export function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function makeCanvas(width: number, height = width): { canvas: HTMLCanvasElement; ctx: CanvasRenderingContext2D } {
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('2D canvas is not available');
  return { canvas, ctx };
}

function finishTexture(canvas: HTMLCanvasElement, opts: { srgb?: boolean; repeat?: boolean; aniso?: number } = {}): THREE.CanvasTexture {
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = opts.srgb === false ? THREE.NoColorSpace : THREE.SRGBColorSpace;
  if (opts.repeat !== false) {
    tex.wrapS = THREE.RepeatWrapping;
    tex.wrapT = THREE.RepeatWrapping;
  }
  tex.anisotropy = opts.aniso ?? 8;
  tex.needsUpdate = true;
  return tex;
}

function speckle(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, rnd: () => number, count: number, light: number, dark: number) {
  for (let i = 0; i < count; i++) {
    const px = x + rnd() * w;
    const py = y + rnd() * h;
    const r = 0.5 + rnd() * 2.2;
    const bright = rnd() > 0.5;
    ctx.fillStyle = bright ? `rgba(255,244,220,${(rnd() * light).toFixed(3)})` : `rgba(10,8,6,${(rnd() * dark).toFixed(3)})`;
    ctx.beginPath();
    ctx.arc(px, py, r, 0, Math.PI * 2);
    ctx.fill();
  }
}

function vein(ctx: CanvasRenderingContext2D, x: number, y: number, len: number, rnd: () => number, color: string, width: number) {
  ctx.strokeStyle = color;
  ctx.lineWidth = width;
  ctx.lineCap = 'round';
  ctx.beginPath();
  let px = x;
  let py = y;
  let angle = rnd() * Math.PI * 2;
  ctx.moveTo(px, py);
  const steps = 6 + Math.floor(rnd() * 8);
  for (let i = 0; i < steps; i++) {
    angle += (rnd() - 0.5) * 1.1;
    px += Math.cos(angle) * (len / steps);
    py += Math.sin(angle) * (len / steps);
    ctx.lineTo(px, py);
  }
  ctx.stroke();
}

export interface BoardTextures {
  map: THREE.CanvasTexture;
  bump: THREE.CanvasTexture;
}

let boardCache: BoardTextures | null = null;

/**
 * One large canvas for the whole 8x8 stone slab: every tile gets its own base tone,
 * speckle, veins and worn edges, with a matching bump map. Rank 8 is drawn at the
 * top of the canvas, which maps to -Z (Black's home side) on the rotated plane.
 */
export function getBoardTextures(): BoardTextures {
  if (boardCache) return boardCache;
  const size = 1024;
  const tile = size / 8;
  const rnd = mulberry32(0x5eed1234);
  const { canvas, ctx } = makeCanvas(size);
  const bumpCanvas = makeCanvas(size);
  const bctx = bumpCanvas.ctx;

  ctx.fillStyle = '#100d0a';
  ctx.fillRect(0, 0, size, size);
  bctx.fillStyle = '#202020';
  bctx.fillRect(0, 0, size, size);

  for (let row = 0; row < 8; row++) {
    for (let col = 0; col < 8; col++) {
      const isDark = (row + col) % 2 === 1; // row 0 is rank 8: a8 (col 0) is light
      const x = col * tile;
      const y = row * tile;
      const pad = 2.5;
      const jitter = (rnd() - 0.5) * 14;

      // Base gradient per tile.
      const grad = ctx.createLinearGradient(x, y, x + tile, y + tile);
      if (isDark) {
        grad.addColorStop(0, `rgb(${44 + jitter},${44 + jitter},${50 + jitter})`);
        grad.addColorStop(0.55, `rgb(${34 + jitter},${34 + jitter},${40 + jitter})`);
        grad.addColorStop(1, `rgb(${26 + jitter},${26 + jitter},${31 + jitter})`);
      } else {
        grad.addColorStop(0, `rgb(${178 + jitter},${168 + jitter},${146 + jitter})`);
        grad.addColorStop(0.55, `rgb(${160 + jitter},${150 + jitter},${128 + jitter})`);
        grad.addColorStop(1, `rgb(${142 + jitter},${132 + jitter},${112 + jitter})`);
      }
      ctx.fillStyle = grad;
      ctx.fillRect(x + pad, y + pad, tile - pad * 2, tile - pad * 2);

      // Worn, slightly chipped tile edge.
      ctx.strokeStyle = isDark ? 'rgba(12,10,9,0.85)' : 'rgba(52,42,30,0.8)';
      ctx.lineWidth = 2.2;
      ctx.strokeRect(x + pad, y + pad, tile - pad * 2, tile - pad * 2);
      ctx.strokeStyle = isDark ? 'rgba(150,140,120,0.10)' : 'rgba(255,246,224,0.22)';
      ctx.lineWidth = 1.2;
      ctx.strokeRect(x + pad + 2, y + pad + 2, tile - pad * 2 - 4, tile - pad * 2 - 4);

      // Specks and veins.
      speckle(ctx, x + pad, y + pad, tile - pad * 2, tile - pad * 2, rnd, 46, isDark ? 0.07 : 0.12, isDark ? 0.35 : 0.16);
      const veins = 1 + Math.floor(rnd() * 2);
      for (let v = 0; v < veins; v++) {
        vein(
          ctx,
          x + pad + rnd() * (tile - pad * 2),
          y + pad + rnd() * (tile - pad * 2),
          tile * (0.45 + rnd() * 0.6),
          rnd,
          isDark ? 'rgba(150,150,165,0.10)' : 'rgba(70,58,44,0.20)',
          0.8 + rnd() * 0.8,
        );
      }
      // A few gold flecks on the dark stone catch the torchlight.
      if (isDark && rnd() > 0.35) {
        for (let g = 0; g < 3; g++) {
          ctx.fillStyle = `rgba(214,176,96,${0.10 + rnd() * 0.16})`;
          ctx.beginPath();
          ctx.arc(x + pad + rnd() * (tile - pad * 2), y + pad + rnd() * (tile - pad * 2), 0.8 + rnd() * 1.3, 0, Math.PI * 2);
          ctx.fill();
        }
      }

      // Bump map for this tile.
      const bBase = isDark ? 112 : 176;
      const bj = Math.floor((rnd() - 0.5) * 26);
      bctx.fillStyle = `rgb(${bBase + bj},${bBase + bj},${bBase + bj})`;
      bctx.fillRect(x + pad, y + pad, tile - pad * 2, tile - pad * 2);
      for (let i = 0; i < 70; i++) {
        const shade = 120 + Math.floor(rnd() * 110);
        bctx.fillStyle = `rgba(${shade},${shade},${shade},0.25)`;
        bctx.fillRect(x + pad + rnd() * (tile - pad * 2), y + pad + rnd() * (tile - pad * 2), 1 + rnd() * 3, 1 + rnd() * 3);
      }
      bctx.strokeStyle = 'rgba(20,20,20,0.9)';
      bctx.lineWidth = 3;
      bctx.strokeRect(x + pad, y + pad, tile - pad * 2, tile - pad * 2);
    }
  }

  // A little overall grime so the board does not look freshly printed.
  for (let i = 0; i < 26; i++) {
    const cx = rnd() * size;
    const cy = rnd() * size;
    const r = 40 + rnd() * 120;
    const g = ctx.createRadialGradient(cx, cy, 0, cx, cy, r);
    g.addColorStop(0, `rgba(8,7,6,${0.05 + rnd() * 0.08})`);
    g.addColorStop(1, 'rgba(8,7,6,0)');
    ctx.fillStyle = g;
    ctx.fillRect(cx - r, cy - r, r * 2, r * 2);
  }

  const map = finishTexture(canvas, { srgb: true, repeat: false, aniso: 16 });
  const bump = finishTexture(bumpCanvas.canvas, { srgb: false, repeat: false, aniso: 8 });
  boardCache = { map, bump };
  return boardCache;
}

let stoneCache: { map: THREE.CanvasTexture; bump: THREE.CanvasTexture } | null = null;

/** Carved dark stone used for the board frame, plinth and ruins. */
export function getStoneTextures(): { map: THREE.CanvasTexture; bump: THREE.CanvasTexture } {
  if (stoneCache) return stoneCache;
  const size = 512;
  const rnd = mulberry32(0xa11ce);
  const { canvas, ctx } = makeCanvas(size);
  const bump = makeCanvas(size);
  const bctx = bump.ctx;

  const g = ctx.createLinearGradient(0, 0, 0, size);
  g.addColorStop(0, '#3a342d');
  g.addColorStop(0.5, '#2c2823');
  g.addColorStop(1, '#211d19');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, size, size);
  bctx.fillStyle = '#808080';
  bctx.fillRect(0, 0, size, size);

  // Ashlar block courses.
  const courses = 8;
  const ch = size / courses;
  for (let c = 0; c < courses; c++) {
    const offset = (c % 2) * (size / 6);
    for (let b = -1; b < 4; b++) {
      const bx = b * (size / 3) + offset;
      const tone = Math.floor((rnd() - 0.5) * 22);
      ctx.fillStyle = `rgba(${40 + tone},${36 + tone},${31 + tone},0.55)`;
      ctx.fillRect(bx + 2, c * ch + 2, size / 3 - 4, ch - 4);
      bctx.fillStyle = `rgb(${128 + tone},${128 + tone},${128 + tone})`;
      bctx.fillRect(bx + 2, c * ch + 2, size / 3 - 4, ch - 4);
      ctx.strokeStyle = 'rgba(8,7,6,0.75)';
      ctx.lineWidth = 3;
      ctx.strokeRect(bx + 2, c * ch + 2, size / 3 - 4, ch - 4);
      bctx.strokeStyle = 'rgba(20,20,20,0.9)';
      bctx.lineWidth = 4;
      bctx.strokeRect(bx + 2, c * ch + 2, size / 3 - 4, ch - 4);
    }
  }
  speckle(ctx, 0, 0, size, size, rnd, 380, 0.07, 0.3);
  for (let i = 0; i < 14; i++) {
    vein(ctx, rnd() * size, rnd() * size, 60 + rnd() * 90, rnd, 'rgba(10,9,8,0.5)', 1 + rnd());
  }
  const map = finishTexture(canvas, { srgb: true });
  const bumpTex = finishTexture(bump.canvas, { srgb: false });
  stoneCache = { map, bump: bumpTex };
  return stoneCache;
}

let groundCache: { map: THREE.CanvasTexture; bump: THREE.CanvasTexture } | null = null;

export function getGroundTextures(): { map: THREE.CanvasTexture; bump: THREE.CanvasTexture } {
  if (groundCache) return groundCache;
  const size = 512;
  const rnd = mulberry32(0x6a0d);
  const { canvas, ctx } = makeCanvas(size);
  const bump = makeCanvas(size);
  const bctx = bump.ctx;
  ctx.fillStyle = '#1d1a16';
  ctx.fillRect(0, 0, size, size);
  bctx.fillStyle = '#808080';
  bctx.fillRect(0, 0, size, size);
  for (let i = 0; i < 240; i++) {
    const x = rnd() * size;
    const y = rnd() * size;
    const r = 8 + rnd() * 46;
    const tone = rnd();
    const col = tone > 0.6 ? `rgba(64,56,42,${0.08 + rnd() * 0.14})` : tone > 0.3 ? `rgba(24,22,20,${0.12 + rnd() * 0.2})` : `rgba(78,70,56,${0.05 + rnd() * 0.1})`;
    const g = ctx.createRadialGradient(x, y, 0, x, y, r);
    g.addColorStop(0, col);
    g.addColorStop(1, 'rgba(0,0,0,0)');
    ctx.fillStyle = g;
    ctx.fillRect(x - r, y - r, r * 2, r * 2);
    const b = bctx.createRadialGradient(x, y, 0, x, y, r);
    const bv = Math.floor(rnd() * 255);
    b.addColorStop(0, `rgba(${bv},${bv},${bv},0.25)`);
    b.addColorStop(1, 'rgba(0,0,0,0)');
    bctx.fillStyle = b;
    bctx.fillRect(x - r, y - r, r * 2, r * 2);
  }
  speckle(ctx, 0, 0, size, size, rnd, 500, 0.06, 0.3);
  const map = finishTexture(canvas, { srgb: true });
  const bumpTex = finishTexture(bump.canvas, { srgb: false });
  groundCache = { map, bump: bumpTex };
  return groundCache;
}

const spriteCache = new Map<string, THREE.CanvasTexture>();

/** Soft radial sprite used for dust, sparks, flashes and glows. */
export function getGlowTexture(kind: 'soft' | 'spark' | 'flash' | 'ember' = 'soft'): THREE.CanvasTexture {
  const cached = spriteCache.get(kind);
  if (cached) return cached;
  const size = 128;
  const { canvas, ctx } = makeCanvas(size);
  const g = ctx.createRadialGradient(size / 2, size / 2, 0, size / 2, size / 2, size / 2);
  if (kind === 'spark') {
    g.addColorStop(0, 'rgba(255,255,255,1)');
    g.addColorStop(0.25, 'rgba(255,235,190,0.95)');
    g.addColorStop(0.6, 'rgba(255,170,70,0.35)');
    g.addColorStop(1, 'rgba(255,120,30,0)');
  } else if (kind === 'flash') {
    g.addColorStop(0, 'rgba(255,255,255,1)');
    g.addColorStop(0.2, 'rgba(255,240,205,0.9)');
    g.addColorStop(0.5, 'rgba(255,200,120,0.35)');
    g.addColorStop(1, 'rgba(255,160,60,0)');
  } else if (kind === 'ember') {
    g.addColorStop(0, 'rgba(255,220,160,1)');
    g.addColorStop(0.4, 'rgba(255,140,50,0.6)');
    g.addColorStop(1, 'rgba(255,90,20,0)');
  } else {
    g.addColorStop(0, 'rgba(255,255,255,0.9)');
    g.addColorStop(0.45, 'rgba(255,255,255,0.4)');
    g.addColorStop(1, 'rgba(255,255,255,0)');
  }
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, size, size);
  const tex = finishTexture(canvas, { srgb: true, repeat: false, aniso: 1 });
  spriteCache.set(kind, tex);
  return tex;
}

/** Crescent slash used by blade impacts. */
export function getSlashTexture(): THREE.CanvasTexture {
  const cached = spriteCache.get('slash');
  if (cached) return cached;
  const size = 256;
  const { canvas, ctx } = makeCanvas(size);
  ctx.clearRect(0, 0, size, size);
  ctx.translate(size / 2, size / 2);
  for (let i = 0; i < 3; i++) {
    ctx.strokeStyle = i === 0 ? 'rgba(255,255,255,1)' : i === 1 ? 'rgba(255,226,170,0.6)' : 'rgba(255,170,90,0.3)';
    ctx.lineWidth = 18 - i * 6;
    ctx.lineCap = 'round';
    ctx.beginPath();
    ctx.arc(0, 0, 96 - i * 10, -1.05, 1.05);
    ctx.stroke();
  }
  const tex = finishTexture(canvas, { srgb: true, repeat: false, aniso: 1 });
  spriteCache.set('slash', tex);
  return tex;
}

function highlightTexture(kind: 'selected' | 'last' | 'check' | 'hover' | 'capture'): THREE.CanvasTexture {
  const key = `hl-${kind}`;
  const cached = spriteCache.get(key);
  if (cached) return cached;
  const size = 256;
  const { canvas, ctx } = makeCanvas(size);
  ctx.clearRect(0, 0, size, size);
  if (kind === 'selected') {
    const g = ctx.createRadialGradient(size / 2, size / 2, 10, size / 2, size / 2, size / 2);
    g.addColorStop(0, 'rgba(255,214,130,0.10)');
    g.addColorStop(0.7, 'rgba(255,196,96,0.18)');
    g.addColorStop(1, 'rgba(255,190,80,0.02)');
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, size, size);
    ctx.strokeStyle = 'rgba(255,214,130,0.95)';
    ctx.lineWidth = 8;
    const m = 18;
    const L = 62;
    ctx.lineCap = 'square';
    for (const [cx, cy, sx, sy] of [[m, m, 1, 1], [size - m, m, -1, 1], [m, size - m, 1, -1], [size - m, size - m, -1, -1]]) {
      ctx.beginPath();
      ctx.moveTo(cx + sx * L, cy);
      ctx.lineTo(cx, cy);
      ctx.lineTo(cx, cy + sy * L);
      ctx.stroke();
    }
    ctx.strokeStyle = 'rgba(255,230,170,0.35)';
    ctx.lineWidth = 3;
    ctx.strokeRect(m, m, size - m * 2, size - m * 2);
  } else if (kind === 'last') {
    const g = ctx.createRadialGradient(size / 2, size / 2, 0, size / 2, size / 2, size / 2);
    g.addColorStop(0, 'rgba(255,214,140,0.30)');
    g.addColorStop(0.75, 'rgba(255,200,110,0.16)');
    g.addColorStop(1, 'rgba(255,190,90,0)');
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, size, size);
  } else if (kind === 'check') {
    const g = ctx.createRadialGradient(size / 2, size / 2, 0, size / 2, size / 2, size / 2);
    g.addColorStop(0, 'rgba(255,70,50,0.65)');
    g.addColorStop(0.6, 'rgba(220,40,30,0.38)');
    g.addColorStop(1, 'rgba(200,20,10,0)');
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, size, size);
  } else if (kind === 'hover') {
    const g = ctx.createRadialGradient(size / 2, size / 2, 0, size / 2, size / 2, size / 2);
    g.addColorStop(0, 'rgba(255,248,230,0.22)');
    g.addColorStop(0.8, 'rgba(255,240,210,0.10)');
    g.addColorStop(1, 'rgba(255,240,210,0)');
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, size, size);
    ctx.strokeStyle = 'rgba(255,244,220,0.45)';
    ctx.lineWidth = 5;
    ctx.strokeRect(10, 10, size - 20, size - 20);
  } else {
    const g = ctx.createRadialGradient(size / 2, size / 2, 0, size / 2, size / 2, size / 2);
    g.addColorStop(0, 'rgba(255,255,255,0)');
    g.addColorStop(0.62, 'rgba(255,120,90,0.0)');
    g.addColorStop(0.74, 'rgba(255,150,110,0.85)');
    g.addColorStop(0.86, 'rgba(255,90,60,0.55)');
    g.addColorStop(1, 'rgba(255,60,40,0)');
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, size, size);
  }
  const tex = finishTexture(canvas, { srgb: true, repeat: false, aniso: 4 });
  spriteCache.set(key, tex);
  return tex;
}

export function getHighlightTexture(kind: 'selected' | 'last' | 'check' | 'hover' | 'capture'): THREE.CanvasTexture {
  return highlightTexture(kind);
}

/** Engraved coordinate label (a-h / 1-8). */
export function getLabelTexture(text: string, color = '#e6cf9a'): THREE.CanvasTexture {
  const key = `label-${text}-${color}`;
  const cached = spriteCache.get(key);
  if (cached) return cached;
  const { canvas, ctx } = makeCanvas(128, 128);
  ctx.clearRect(0, 0, 128, 128);
  ctx.font = '700 84px Cinzel, Georgia, serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.shadowColor = 'rgba(0,0,0,0.8)';
  ctx.shadowBlur = 10;
  ctx.fillStyle = color;
  ctx.fillText(text, 64, 70);
  const tex = finishTexture(canvas, { srgb: true, repeat: false, aniso: 4 });
  spriteCache.set(key, tex);
  return tex;
}

/** Cloth banner with a simple heraldic sigil (crown, sword, cross, tower). */
export function getBannerTexture(sigil: 'crown' | 'sword' | 'cross' | 'tower', team: 'w' | 'b'): THREE.CanvasTexture {
  const key = `banner-${sigil}-${team}`;
  const cached = spriteCache.get(key);
  if (cached) return cached;
  const { canvas, ctx } = makeCanvas(256, 512);
  const base = team === 'w' ? '#2c3d63' : '#5a1f1c';
  const base2 = team === 'w' ? '#1b2742' : '#3a1311';
  const trim = team === 'w' ? '#d9b768' : '#b8863c';
  const cloth = ctx.createLinearGradient(0, 0, 256, 0);
  cloth.addColorStop(0, base2);
  cloth.addColorStop(0.5, base);
  cloth.addColorStop(1, base2);
  ctx.fillStyle = cloth;
  ctx.fillRect(0, 0, 256, 512);
  // Folds.
  for (let i = 0; i < 7; i++) {
    const x = 18 + i * 36;
    const g = ctx.createLinearGradient(x - 14, 0, x + 14, 0);
    g.addColorStop(0, 'rgba(0,0,0,0)');
    g.addColorStop(0.5, 'rgba(0,0,0,0.28)');
    g.addColorStop(1, 'rgba(0,0,0,0)');
    ctx.fillStyle = g;
    ctx.fillRect(x - 14, 0, 28, 512);
  }
  ctx.strokeStyle = trim;
  ctx.lineWidth = 8;
  ctx.strokeRect(14, 14, 228, 484);
  ctx.fillStyle = trim;
  ctx.beginPath();
  ctx.moveTo(0, 512);
  ctx.lineTo(128, 440);
  ctx.lineTo(256, 512);
  ctx.lineTo(256, 512);
  ctx.closePath();
  ctx.globalCompositeOperation = 'destination-out';
  ctx.fill();
  ctx.globalCompositeOperation = 'source-over';
  // Sigil.
  ctx.fillStyle = trim;
  ctx.strokeStyle = trim;
  ctx.lineWidth = 10;
  const cx = 128;
  const cy = 220;
  if (sigil === 'crown') {
    ctx.beginPath();
    ctx.moveTo(cx - 62, cy + 34);
    ctx.lineTo(cx - 72, cy - 34);
    ctx.lineTo(cx - 30, cy);
    ctx.lineTo(cx, cy - 56);
    ctx.lineTo(cx + 30, cy);
    ctx.lineTo(cx + 72, cy - 34);
    ctx.lineTo(cx + 62, cy + 34);
    ctx.closePath();
    ctx.fill();
    ctx.fillRect(cx - 62, cy + 46, 124, 16);
  } else if (sigil === 'sword') {
    ctx.beginPath();
    ctx.moveTo(cx, cy - 90);
    ctx.lineTo(cx + 16, cy - 56);
    ctx.lineTo(cx + 16, cy + 40);
    ctx.lineTo(cx - 16, cy + 40);
    ctx.lineTo(cx - 16, cy - 56);
    ctx.closePath();
    ctx.fill();
    ctx.fillRect(cx - 46, cy + 40, 92, 14);
    ctx.fillRect(cx - 8, cy + 54, 16, 46);
    ctx.beginPath();
    ctx.arc(cx, cy + 104, 11, 0, Math.PI * 2);
    ctx.fill();
  } else if (sigil === 'cross') {
    ctx.fillRect(cx - 12, cy - 86, 24, 172);
    ctx.fillRect(cx - 56, cy - 34, 112, 24);
    ctx.beginPath();
    ctx.arc(cx, cy - 88, 16, 0, Math.PI * 2);
    ctx.fill();
  } else {
    ctx.fillRect(cx - 40, cy - 20, 80, 110);
    for (let i = 0; i < 3; i++) ctx.fillRect(cx - 46 + i * 36, cy - 48, 22, 30);
    ctx.beginPath();
    ctx.moveTo(cx - 22, cy + 90);
    ctx.lineTo(cx - 22, cy + 50);
    ctx.arc(cx, cy + 50, 22, Math.PI, 0, true);
    ctx.lineTo(cx + 22, cy + 90);
    ctx.closePath();
    ctx.fillStyle = base2;
    ctx.fill();
  }
  const tex = finishTexture(canvas, { srgb: true, repeat: false, aniso: 4 });
  spriteCache.set(key, tex);
  return tex;
}
