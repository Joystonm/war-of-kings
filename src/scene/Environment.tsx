import { useLayoutEffect, useMemo, useRef } from 'react';
import * as THREE from 'three';
import { useFrame } from '@react-three/fiber';
import { useGameStore } from '../game/gameState.ts';
import { mulberry32 } from './textures.ts';
import { getBannerTexture, getGlowTexture, getGroundTextures, getStoneTextures } from './textures.ts';

const GROUND_Y = -1.72;

function SkyDome() {
  const material = useMemo(
    () =>
      new THREE.ShaderMaterial({
        side: THREE.BackSide,
        depthWrite: false,
        fog: false,
        uniforms: {},
        vertexShader: /* glsl */ `
          varying vec3 vDir;
          void main() {
            vDir = normalize(position);
            gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
          }
        `,
        fragmentShader: /* glsl */ `
          varying vec3 vDir;
          void main() {
            vec3 d = normalize(vDir);
            float h = d.y;
            vec3 zenith = vec3(0.035, 0.055, 0.095);
            vec3 mid = vec3(0.16, 0.14, 0.16);
            vec3 horizon = vec3(0.52, 0.27, 0.13);
            vec3 ground = vec3(0.035, 0.03, 0.028);
            vec3 col = mix(mid, zenith, smoothstep(0.05, 0.6, h));
            col = mix(horizon, col, smoothstep(0.0, 0.28, h));
            col = mix(ground, col, smoothstep(-0.1, 0.015, h));
            float s = max(dot(d, normalize(vec3(-0.36, 0.13, -0.92))), 0.0);
            col += vec3(1.0, 0.52, 0.22) * pow(s, 10.0) * 0.5;
            col += vec3(1.0, 0.72, 0.4) * pow(s, 90.0) * 1.4;
            // Thin cloud bands near the horizon.
            float band = sin(h * 42.0 + d.x * 5.0) * 0.5 + 0.5;
            col += vec3(0.2, 0.11, 0.07) * band * smoothstep(0.02, 0.16, h) * (1.0 - smoothstep(0.16, 0.4, h)) * 0.55;
            gl_FragColor = vec4(col, 1.0);
          }
        `,
      }),
    [],
  );
  return (
    <mesh material={material} scale={[160, 160, 160]} renderOrder={-10}>
      <sphereGeometry args={[1, 32, 20]} />
    </mesh>
  );
}

function Ground() {
  const map = useMemo(() => {
    const t = getGroundTextures();
    const m = t.map.clone();
    m.needsUpdate = true;
    m.repeat.set(16, 16);
    return m;
  }, []);
  const bump = useMemo(() => {
    const t = getGroundTextures();
    const b = t.bump.clone();
    b.needsUpdate = true;
    b.repeat.set(16, 16);
    return b;
  }, []);
  return (
    <mesh rotation-x={-Math.PI / 2} position-y={GROUND_Y} receiveShadow>
      <planeGeometry args={[190, 190]} />
      <meshStandardMaterial map={map} bumpMap={bump} bumpScale={2} roughness={0.96} metalness={0.02} color={0x9a9186} />
    </mesh>
  );
}

/** Ruined masonry: broken walls, towers and arches surrounding the board. */
function Ruins() {
  const mats = useMemo(() => {
    const stone = getStoneTextures();
    const make = (repeatX: number, repeatY: number, color: number) => {
      const map = stone.map.clone();
      map.needsUpdate = true;
      map.repeat.set(repeatX, repeatY);
      const bump = stone.bump.clone();
      bump.needsUpdate = true;
      bump.repeat.set(repeatX, repeatY);
      return new THREE.MeshStandardMaterial({ map, bumpMap: bump, bumpScale: 1.5, roughness: 0.9, metalness: 0.06, color });
    };
    return {
      near: make(2, 2, 0x8f8676),
      far: make(3, 4, 0x6f6a63),
      darkest: make(2, 2, 0x4d4a47),
    };
  }, []);

  const blocks = useMemo(() => {
    // [x, y, z, w, h, d, ry, material]
    const list: [number, number, number, number, number, number, number, 'near' | 'far' | 'darkest'][] = [
      // Great gatehouse far behind Black's side.
      [-9.5, 3.2, -21, 4.2, 10.2, 4.2, 0, 'far'],
      [9.5, 2.6, -21, 4.2, 9.0, 4.2, 0, 'far'],
      [0, 1.4, -21.6, 15.2, 6.6, 3.4, 0, 'far'],
      [-3.9, 5.2, -21, 3.4, 3.2, 3.8, 0, 'far'],
      [3.9, 4.6, -21, 3.4, 4.4, 3.8, 0, 'far'],
      // Left ruin wall, receding.
      [-15.5, 1.8, -7, 2.6, 7.2, 11, 0.32, 'near'],
      [-16.2, 2.6, 5, 2.4, 8.6, 6, 0.18, 'near'],
      [-13.4, 0.6, -14.5, 6.5, 4.6, 2.4, -0.5, 'near'],
      // Right ruin tower and broken wall.
      [15.8, 2.4, -6, 4.4, 8.4, 4.4, -0.2, 'near'],
      [17.6, 1.2, 4.5, 2.6, 5.8, 8, 0.42, 'near'],
      [13.8, 0.4, 12.5, 7.5, 4.2, 2.4, 0.72, 'darkest'],
      // Low collapsed blocks near the field.
      [-11.4, -0.4, 9.6, 3.2, 2.4, 2.2, 0.5, 'darkest'],
      [11.2, -0.6, -11.2, 3.4, 2.2, 2.6, -0.4, 'darkest'],
      [0.5, -0.7, -13.6, 6.4, 2.0, 2.2, 0.06, 'darkest'],
      [-7.5, -0.8, -12.4, 3.6, 1.8, 2.0, 0.3, 'darkest'],
      [7.2, -0.8, 13.8, 5.2, 1.8, 2.0, -0.25, 'darkest'],
      // Distant skyline silhouettes.
      [-34, 5, -52, 9, 16, 9, 0.3, 'darkest'],
      [-18, 3, -58, 11, 12, 9, -0.1, 'darkest'],
      [22, 4, -55, 10, 14, 9, 0.2, 'darkest'],
      [40, 3, -46, 8, 11, 8, -0.4, 'darkest'],
    ];
    return list;
  }, []);

  return (
    <group name="ruins">
      {blocks.map(([x, y, z, w, h, d, ry, mat], i) => (
        <mesh key={i} position={[x, y, z]} rotation-y={ry} material={mats[mat]} castShadow={Math.abs(x) < 18 && z > -25} receiveShadow>
          <boxGeometry args={[w, h, d]} />
        </mesh>
      ))}
      {/* Crenellations on the gatehouse towers */}
      {[-11.2, -9.5, -7.8, 7.8, 9.5, 11.2].map((x, i) => (
        <mesh key={`c${i}`} position={[x, 8.6 + (i > 2 ? 0.6 : 0), -19.2]} material={mats.far} castShadow>
          <boxGeometry args={[0.9, 1.1, 0.9]} />
        </mesh>
      ))}
      {/* Gate arch (two piers and a lintel) */}
      <mesh position={[-2.3, 1.6, -19.6]} material={mats.near} castShadow receiveShadow>
        <boxGeometry args={[1.4, 4.6, 2.2]} />
      </mesh>
      <mesh position={[2.3, 1.6, -19.6]} material={mats.near} castShadow receiveShadow>
        <boxGeometry args={[1.4, 4.6, 2.2]} />
      </mesh>
      <mesh position={[0, 4.4, -19.6]} material={mats.near} castShadow>
        <boxGeometry args={[6.2, 1.3, 2.3]} />
      </mesh>
      {/* Gate torches: warm embers glowing in the dark */}
      {[-2.3, 2.3].map((x) => (
        <sprite key={`gt${x}`} position={[x, 3.2, -18.3]} scale={[1.6, 1.6, 1]}>
          <spriteMaterial map={getGlowTexture('ember')} color="#ffb066" transparent opacity={0.9} depthWrite={false} blending={THREE.AdditiveBlending} toneMapped={false} />
        </sprite>
      ))}
      {/* A warm light spilling from the gate */}
      <pointLight position={[0, 3.4, -17]} color="#ff9a52" intensity={18} distance={22} decay={2} />
    </group>
  );
}

function BrokenPillar({ position, height, radius, tilt = 0, broken = true, material }: { position: [number, number, number]; height: number; radius: number; tilt?: number; broken?: boolean; material: THREE.Material }) {
  return (
    <group position={position} rotation-z={tilt}>
      {/* Plinth */}
      <mesh position-y={0.25} material={material} castShadow receiveShadow>
        <boxGeometry args={[radius * 2.9, 0.5, radius * 2.9]} />
      </mesh>
      {/* Shaft */}
      <mesh position-y={0.5 + height / 2} material={material} castShadow receiveShadow>
        <cylinderGeometry args={[radius * 0.92, radius, height, 14]} />
      </mesh>
      {/* Capital or broken crown */}
      {broken ? (
        <mesh position={[radius * 0.25, 0.5 + height + 0.12, 0]} rotation={[0.2, 0.4, 0.5]} material={material} castShadow>
          <boxGeometry args={[radius * 1.7, radius * 0.9, radius * 1.5]} />
        </mesh>
      ) : (
        <mesh position-y={0.5 + height + 0.18} material={material} castShadow>
          <boxGeometry args={[radius * 2.6, 0.36, radius * 2.6]} />
        </mesh>
      )}
    </group>
  );
}

function Pillars() {
  const mat = useMemo(() => {
    const stone = getStoneTextures();
    const map = stone.map.clone();
    map.needsUpdate = true;
    map.repeat.set(1, 2);
    return new THREE.MeshStandardMaterial({ map, roughness: 0.88, metalness: 0.05, color: 0x8a8172 });
  }, []);
  const pillars: { p: [number, number, number]; h: number; r: number; tilt: number; broken: boolean }[] = [
    { p: [-8.6, GROUND_Y, -8.2], h: 6.4, r: 0.56, tilt: 0.02, broken: false },
    { p: [8.9, GROUND_Y, -8.4], h: 5.2, r: 0.56, tilt: -0.03, broken: true },
    { p: [-9.4, GROUND_Y, 7.6], h: 3.1, r: 0.6, tilt: 0.05, broken: true },
    { p: [9.6, GROUND_Y, 7.2], h: 6.2, r: 0.56, tilt: -0.02, broken: false },
    { p: [-6.9, GROUND_Y, -11.6], h: 4.2, r: 0.5, tilt: 0.08, broken: true },
    { p: [7.1, GROUND_Y, -11.4], h: 6.8, r: 0.5, tilt: -0.01, broken: false },
    { p: [0.4, GROUND_Y, -12.6], h: 2.4, r: 0.52, tilt: 0.16, broken: true },
    { p: [-12.4, GROUND_Y, 0.4], h: 5.6, r: 0.5, tilt: 0.03, broken: false },
    { p: [12.6, GROUND_Y, -0.6], h: 3.8, r: 0.5, tilt: -0.06, broken: true },
  ];
  return (
    <group name="pillars">
      {pillars.map((pl, i) => (
        <BrokenPillar key={i} position={pl.p} height={pl.h} radius={pl.r} tilt={pl.tilt} broken={pl.broken} material={mat} />
      ))}
      {/* Fallen column drums */}
      {[
        [-7.6, 0.3, 9.8, 1.5],
        [7.9, 0.3, -10.4, 1.7],
        [10.2, 0.3, 8.6, 1.3],
      ].map(([x, y, z, len], i) => (
        <mesh key={`d${i}`} position={[x, y, z]} rotation={[0, i * 1.1, Math.PI / 2]} material={mat} castShadow receiveShadow>
          <cylinderGeometry args={[0.5, 0.5, len, 14]} />
        </mesh>
      ))}
    </group>
  );
}

interface BannerProps {
  position: [number, number, number];
  rotationY: number;
  sigil: 'crown' | 'sword' | 'cross' | 'tower';
  team: 'w' | 'b';
  height?: number;
  width?: number;
}

function Banner({ position, rotationY, sigil, team, height = 2.9, width = 1.25 }: BannerProps) {
  const material = useMemo(() => {
    return new THREE.ShaderMaterial({
      transparent: true,
      side: THREE.DoubleSide,
      fog: true,
      uniforms: {
        uTime: { value: 0 },
        uPhase: { value: Math.random() * 10 },
        uMap: { value: getBannerTexture(sigil, team) },
        ...THREE.UniformsUtils.clone(THREE.UniformsLib.fog),
      },
      vertexShader: /* glsl */ `
        uniform float uTime;
        uniform float uPhase;
        varying vec2 vUv;
        #include <fog_pars_vertex>
        void main() {
          vUv = uv;
          vec3 p = position;
          float free = 1.0 - uv.y;
          float sway = sin(uTime * 1.7 + uPhase + p.y * 2.1) * 0.11 + sin(uTime * 2.9 + uPhase * 1.7 + p.y * 4.2) * 0.035;
          p.z += sway * free;
          p.x += sin(uTime * 1.1 + uPhase) * 0.05 * free;
          vec4 mvPosition = modelViewMatrix * vec4(p, 1.0);
          gl_Position = projectionMatrix * mvPosition;
          #include <fog_vertex>
        }
      `,
      fragmentShader: /* glsl */ `
        uniform sampler2D uMap;
        varying vec2 vUv;
        #include <fog_pars_fragment>
        void main() {
          vec4 tex = texture2D(uMap, vUv);
          if (tex.a < 0.45) discard;
          vec3 col = tex.rgb * mix(0.62, 1.08, vUv.y);
          gl_FragColor = vec4(col, 1.0);
          #include <fog_fragment>
        }
      `,
    });
  }, [sigil, team]);

  useFrame((state) => {
    material.uniforms.uTime.value = state.clock.elapsedTime;
  });

  const poleH = height + 2.4;
  return (
    <group position={position} rotation-y={rotationY}>
      {/* Pole */}
      <mesh position={[0, poleH / 2 + 0.3, 0]} castShadow>
        <cylinderGeometry args={[0.045, 0.06, poleH, 8]} />
        <meshStandardMaterial color={0x2a2118} roughness={0.8} metalness={0.15} />
      </mesh>
      {/* Finial */}
      <mesh position={[0, poleH + 0.4, 0]}>
        <sphereGeometry args={[0.09, 12, 10]} />
        <meshStandardMaterial color={0xc9a45c} roughness={0.3} metalness={0.9} emissive={0x3a2a0c} emissiveIntensity={0.4} />
      </mesh>
      {/* Crossbar */}
      <mesh position={[0, poleH - 0.05, 0]} rotation-z={Math.PI / 2}>
        <cylinderGeometry args={[0.035, 0.035, width + 0.3, 8]} />
        <meshStandardMaterial color={0x2a2118} roughness={0.8} metalness={0.15} />
      </mesh>
      {/* Cloth */}
      <mesh position={[width / 2 + 0.05, poleH - 0.08 - height / 2, 0.03]} material={material}>
        <planeGeometry args={[width, height, 10, 16]} />
      </mesh>
    </group>
  );
}

function Banners() {
  return (
    <group name="banners">
      <Banner position={[-6.6, GROUND_Y, 7.4]} rotationY={0.35} sigil="crown" team="w" />
      <Banner position={[6.6, GROUND_Y, 7.4]} rotationY={-0.35} sigil="sword" team="w" />
      <Banner position={[-6.6, GROUND_Y, -7.4]} rotationY={Math.PI - 0.35} sigil="tower" team="b" />
      <Banner position={[6.6, GROUND_Y, -7.4]} rotationY={Math.PI + 0.35} sigil="cross" team="b" />
      <Banner position={[-12.4, GROUND_Y, -4.2]} rotationY={0.9} sigil="cross" team="b" height={3.6} width={1.5} />
      <Banner position={[12.6, GROUND_Y, 3.6]} rotationY={-0.9} sigil="crown" team="w" height={3.6} width={1.5} />
    </group>
  );
}

function Brazier({ position, phase, quality }: { position: [number, number, number]; phase: number; quality: string }) {
  const light = useRef<THREE.PointLight>(null);
  const flame = useRef<THREE.Sprite>(null);
  const core = useRef<THREE.Sprite>(null);
  const emberTex = useMemo(() => getGlowTexture('ember'), []);
  const flashTex = useMemo(() => getGlowTexture('flash'), []);

  useFrame((state) => {
    const t = state.clock.elapsedTime;
    const flicker = 0.84 + 0.11 * Math.sin(t * 11 + phase) + 0.07 * Math.sin(t * 23 + phase * 2.1) + 0.04 * Math.sin(t * 37 + phase);
    if (light.current) light.current.intensity = (quality === 'low' ? 9 : 20) * flicker;
    if (flame.current) {
      const s = 1.0 + 0.16 * Math.sin(t * 13 + phase);
      flame.current.scale.set(1.05 * s, 1.55 * s, 1);
    }
    if (core.current) {
      const s = 0.62 + 0.1 * Math.sin(t * 19 + phase);
      core.current.scale.set(s, s * 1.2, 1);
    }
  });

  const bowlY = 0.86;
  return (
    <group position={position}>
      {/* Tall stone pedestal rising from the ground to just above board height */}
      <mesh position-y={0.1} castShadow receiveShadow>
        <boxGeometry args={[0.9, 0.36, 0.9]} />
        <meshStandardMaterial color={0x3a342d} roughness={0.9} />
      </mesh>
      <mesh position-y={0.62} castShadow receiveShadow>
        <cylinderGeometry args={[0.2, 0.3, 0.9, 10]} />
        <meshStandardMaterial color={0x3a342d} roughness={0.9} />
      </mesh>
      {/* Iron bowl */}
      <mesh position-y={bowlY} castShadow>
        <cylinderGeometry args={[0.46, 0.26, 0.3, 14, 1, true]} />
        <meshStandardMaterial color={0x1d1b1a} roughness={0.55} metalness={0.75} side={THREE.DoubleSide} />
      </mesh>
      <mesh position-y={bowlY + 0.06}>
        <cylinderGeometry args={[0.4, 0.4, 0.08, 14]} />
        <meshStandardMaterial color={0x1a1410} roughness={1} emissive={0xff5a1a} emissiveIntensity={0.9} />
      </mesh>
      <sprite ref={flame} position={[0, bowlY + 0.62, 0]} scale={[1.05, 1.55, 1]}>
        <spriteMaterial map={emberTex} color="#ff9a4a" transparent opacity={0.92} depthWrite={false} blending={THREE.AdditiveBlending} toneMapped={false} />
      </sprite>
      <sprite ref={core} position={[0, bowlY + 0.42, 0]} scale={[0.62, 0.74, 1]}>
        <spriteMaterial map={flashTex} color="#ffe2a0" transparent opacity={0.95} depthWrite={false} blending={THREE.AdditiveBlending} toneMapped={false} />
      </sprite>
      <pointLight ref={light} position={[0, bowlY + 0.75, 0]} color="#ff9a4a" intensity={20} distance={15} decay={2} />
    </group>
  );
}

function Braziers() {
  const quality = useGameStore((s) => s.settings.quality);
  const corners: [number, number, number][] = [
    [-6.5, GROUND_Y, 6.5],
    [6.5, GROUND_Y, 6.5],
    [-6.5, GROUND_Y, -6.5],
    [6.5, GROUND_Y, -6.5],
  ];
  const active = quality === 'low' ? corners.slice(0, 2) : corners;
  return (
    <group name="braziers">
      {active.map((c, i) => (
        <Brazier key={i} position={c} phase={i * 2.3} quality={quality} />
      ))}
    </group>
  );
}

function StuckSword({ position, rotation, scale = 1 }: { position: [number, number, number]; rotation: [number, number, number]; scale?: number }) {
  const mat = useMemo(() => new THREE.MeshStandardMaterial({ color: 0x6c727c, roughness: 0.42, metalness: 0.86 }), []);
  const dark = useMemo(() => new THREE.MeshStandardMaterial({ color: 0x2a2119, roughness: 0.8, metalness: 0.1 }), []);
  return (
    <group position={position} rotation={rotation} scale={scale}>
      <mesh position-y={0.55} material={mat} castShadow>
        <boxGeometry args={[0.06, 1.15, 0.018]} />
      </mesh>
      <mesh position-y={1.14} material={mat} castShadow>
        <boxGeometry args={[0.32, 0.055, 0.06]} />
      </mesh>
      <mesh position-y={1.28} material={dark}>
        <cylinderGeometry args={[0.024, 0.028, 0.24, 8]} />
      </mesh>
      <mesh position-y={1.42} material={mat}>
        <sphereGeometry args={[0.045, 10, 8]} />
      </mesh>
    </group>
  );
}

function ScatteredArms() {
  const shieldMat = useMemo(() => new THREE.MeshStandardMaterial({ color: 0x4a3f34, roughness: 0.62, metalness: 0.45 }), []);
  const bossMat = useMemo(() => new THREE.MeshStandardMaterial({ color: 0x8a8172, roughness: 0.4, metalness: 0.85 }), []);
  const rockMat = useMemo(() => new THREE.MeshStandardMaterial({ color: 0x3c3833, roughness: 0.95, metalness: 0.02 }), []);
  const rocks = useMemo(() => {
    const rnd = mulberry32(0x0deb21);
    const arr: { p: [number, number, number]; s: [number, number, number]; r: [number, number, number] }[] = [];
    for (let i = 0; i < 46; i++) {
      const a = rnd() * Math.PI * 2;
      const r = 6.9 + rnd() * 10.5;
      const s = 0.16 + rnd() * 0.5;
      arr.push({
        p: [Math.cos(a) * r, GROUND_Y + s * 0.35, Math.sin(a) * r],
        s: [s * (0.8 + rnd() * 0.6), s * (0.5 + rnd() * 0.5), s * (0.8 + rnd() * 0.6)],
        r: [rnd() * 3, rnd() * 3, rnd() * 3],
      });
    }
    return arr;
  }, []);
  const rockRef = useRef<THREE.InstancedMesh>(null);
  useLayoutEffect(() => {
    const mesh = rockRef.current;
    if (!mesh) return;
    const dummy = new THREE.Object3D();
    rocks.forEach((rock, i) => {
      dummy.position.set(...rock.p);
      dummy.rotation.set(...rock.r);
      dummy.scale.set(...rock.s);
      dummy.updateMatrix();
      mesh.setMatrixAt(i, dummy.matrix);
    });
    mesh.instanceMatrix.needsUpdate = true;
  }, [rocks]);

  const shields: { p: [number, number, number]; r: [number, number, number] }[] = [
    { p: [-7.8, GROUND_Y + 0.42, 4.6], r: [1.2, 0.4, 0.1] },
    { p: [8.2, GROUND_Y + 0.42, 2.4], r: [1.25, -0.5, -0.15] },
    { p: [5.8, GROUND_Y + 0.42, -8.4], r: [-1.2, 0.3, 0.1] },
    { p: [-8.9, GROUND_Y + 0.42, -3.4], r: [1.3, 0.1, 0.2] },
  ];

  return (
    <group name="scattered-arms">
      <instancedMesh ref={rockRef} args={[undefined, undefined, rocks.length]} material={rockMat} castShadow receiveShadow>
        <dodecahedronGeometry args={[1, 0]} />
      </instancedMesh>
      {shields.map((s, i) => (
        <group key={i} position={s.p} rotation={s.r}>
          <mesh material={shieldMat} castShadow>
            <cylinderGeometry args={[0.46, 0.46, 0.07, 18]} />
          </mesh>
          <mesh position-y={0.06} material={bossMat}>
            <sphereGeometry args={[0.11, 12, 8]} />
          </mesh>
        </group>
      ))}
      <StuckSword position={[-7.4, GROUND_Y, 5.8]} rotation={[0.12, 0.6, 0.3]} scale={1.15} />
      <StuckSword position={[7.9, GROUND_Y, 4.9]} rotation={[-0.1, -0.8, -0.24]} />
      <StuckSword position={[6.4, GROUND_Y, -7.9]} rotation={[0.16, 0.2, 0.42]} scale={1.05} />
      <StuckSword position={[-7.1, GROUND_Y, -8.3]} rotation={[-0.08, 2.2, -0.3]} />
      <StuckSword position={[10.6, GROUND_Y, -3.2]} rotation={[0.2, 1.1, 0.5]} scale={1.25} />
      <StuckSword position={[-10.2, GROUND_Y, 1.2]} rotation={[-0.14, -0.4, -0.36]} scale={1.1} />
    </group>
  );
}

/** Drifting embers and dust motes that catch the firelight. */
function DustMotes() {
  const quality = useGameStore((s) => s.settings.quality);
  const count = quality === 'low' ? 90 : quality === 'medium' ? 160 : 240;
  const group = useRef<THREE.Group>(null);
  const geometry = useMemo(() => {
    const rnd = mulberry32(0xd057);
    const positions = new Float32Array(count * 3);
    for (let i = 0; i < count; i++) {
      positions[i * 3] = (rnd() - 0.5) * 24;
      positions[i * 3 + 1] = -0.6 + rnd() * 8.5;
      positions[i * 3 + 2] = (rnd() - 0.5) * 24;
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
    return geo;
  }, [count]);

  useFrame((state) => {
    const g = group.current;
    if (!g) return;
    const t = state.clock.elapsedTime;
    g.rotation.y = t * 0.012;
    g.position.y = Math.sin(t * 0.35) * 0.22;
  });

  return (
    <group ref={group}>
      <points geometry={geometry}>
        <pointsMaterial
          map={getGlowTexture('ember')}
          color="#ffbe78"
          size={0.085}
          sizeAttenuation
          transparent
          opacity={0.5}
          depthWrite={false}
          blending={THREE.AdditiveBlending}
          toneMapped={false}
        />
      </points>
    </group>
  );
}

/** Low fog banks rolling around the plinth. */
function GroundMist() {
  const group = useRef<THREE.Group>(null);
  const tex = useMemo(() => getGlowTexture('soft'), []);
  const planes = useMemo(
    () => [
      { p: [-7, -1.35, 2], s: 15, r: 0.2 },
      { p: [7.5, -1.3, -2.5], s: 16, r: 1.4 },
      { p: [0, -1.2, -8.5], s: 18, r: 2.6 },
      { p: [-2, -1.25, 8.5], s: 16, r: 0.9 },
      { p: [10, -1.35, 6], s: 12, r: 2.1 },
      { p: [-10.5, -1.35, -6], s: 12, r: 0.5 },
    ],
    [],
  );
  useFrame((state) => {
    const g = group.current;
    if (!g) return;
    const t = state.clock.elapsedTime;
    g.children.forEach((child, i) => {
      child.rotation.z = planes[i].r + t * 0.02 * (i % 2 === 0 ? 1 : -1);
      child.position.x = planes[i].p[0] + Math.sin(t * 0.08 + i) * 1.2;
    });
  });
  return (
    <group ref={group}>
      {planes.map((pl, i) => (
        <mesh key={i} position={pl.p} rotation-x={-Math.PI / 2} renderOrder={1}>
          <planeGeometry args={[pl.s, pl.s]} />
          <meshBasicMaterial map={tex} color="#9a8a78" transparent opacity={0.075} depthWrite={false} blending={THREE.AdditiveBlending} toneMapped={false} />
        </mesh>
      ))}
    </group>
  );
}

/** Sun/moon key light, cool fill and hemisphere ambient, tuned by quality. */
function Lighting() {
  const quality = useGameStore((s) => s.settings.quality);
  const shadowSize = quality === 'high' ? 2048 : quality === 'medium' ? 1024 : 0;
  const light = useRef<THREE.DirectionalLight>(null);

  useLayoutEffect(() => {
    const l = light.current;
    if (!l) return;
    l.shadow.mapSize.set(Math.max(512, shadowSize), Math.max(512, shadowSize));
    l.shadow.camera.near = 1;
    l.shadow.camera.far = 60;
    l.shadow.camera.left = -11;
    l.shadow.camera.right = 11;
    l.shadow.camera.top = 11;
    l.shadow.camera.bottom = -11;
    l.shadow.bias = -0.0006;
    l.shadow.normalBias = 0.03;
    l.shadow.radius = 3;
    l.shadow.camera.updateProjectionMatrix();
    if (l.shadow.map) {
      l.shadow.map.dispose();
      // Force three.js to recreate the shadow map at the new resolution.
      (l.shadow as unknown as { map: null }).map = null;
    }
  }, [shadowSize]);

  return (
    <>
      <hemisphereLight args={['#93a4c4', '#2a2018', 0.62]} />
      {/* Warm low sun from behind the castle: long shadows across the board. */}
      <directionalLight
        ref={light}
        position={[-10.5, 13.5, -9.5]}
        intensity={2.5}
        color="#ffd3a0"
        castShadow={shadowSize > 0}
      />
      {/* Cool fill from the viewer's side so White's pieces read clearly. */}
      <directionalLight position={[7, 8, 12]} intensity={0.72} color="#93a6cc" />
      {/* Faint bounce from the ground. */}
      <pointLight position={[0, -0.6, 0]} color="#ff9a52" intensity={3.5} distance={7} decay={2} />
    </>
  );
}

export function Environment() {
  return (
    <group name="environment">
      <SkyDome />
      <fogExp2 attach="fog" args={['#17120f', 0.019]} />
      <Lighting />
      <Ground />
      <Ruins />
      <Pillars />
      <Banners />
      <Braziers />
      <ScatteredArms />
      <GroundMist />
      <DustMotes />
    </group>
  );
}
