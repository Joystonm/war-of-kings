import { useCallback, useMemo, useRef, useState } from 'react';
import * as THREE from 'three';
import { useFrame, type ThreeEvent } from '@react-three/fiber';
import { isInputLocked, useGameStore } from '../game/gameState.ts';
import type { PieceColor, SquareName } from '../game/types.ts';
import { FILES, RANKS, squareToWorld, worldToSquare } from '../utils/boardCoordinates.ts';
import {
  getBoardTextures,
  getHighlightTexture,
  getLabelTexture,
  getStoneTextures,
} from './textures.ts';

const BOARD_HALF = 4;
const FRAME_WIDTH = 1.15;
const FRAME_OUTER = BOARD_HALF + FRAME_WIDTH; // 5.15

/** Shared, lazily created material helpers keep the board to a handful of draw calls. */
function useBoardMaterials() {
  return useMemo(() => {
    const board = getBoardTextures();
    const stone = getStoneTextures();

    const frameMap = stone.map.clone();
    frameMap.needsUpdate = true;
    frameMap.repeat.set(3, 0.35);
    const frameBump = stone.bump.clone();
    frameBump.needsUpdate = true;
    frameBump.repeat.set(3, 0.35);

    const plinthMap = stone.map.clone();
    plinthMap.needsUpdate = true;
    plinthMap.repeat.set(5, 1.2);
    const plinthBump = stone.bump.clone();
    plinthBump.needsUpdate = true;
    plinthBump.repeat.set(5, 1.2);

    return {
      top: new THREE.MeshStandardMaterial({
        map: board.map,
        bumpMap: board.bump,
        bumpScale: 1.4,
        roughness: 0.74,
        metalness: 0.1,
        envMapIntensity: 0.6,
      }),
      slab: new THREE.MeshStandardMaterial({ color: 0x1b1815, roughness: 0.9, metalness: 0.05 }),
      frame: new THREE.MeshStandardMaterial({
        map: frameMap,
        bumpMap: frameBump,
        bumpScale: 1.2,
        roughness: 0.82,
        metalness: 0.12,
        color: 0xb8ad9c,
      }),
      plinth: new THREE.MeshStandardMaterial({
        map: plinthMap,
        bumpMap: plinthBump,
        bumpScale: 1.2,
        roughness: 0.9,
        metalness: 0.08,
        color: 0x9c9282,
      }),
      gold: new THREE.MeshStandardMaterial({ color: 0xc9a45c, roughness: 0.32, metalness: 0.92, emissive: 0x3a2a0c, emissiveIntensity: 0.35 }),
    };
  }, []);
}

function FrameLabel({ text, position, rotationZ = 0, color }: { text: string; position: [number, number, number]; rotationZ?: number; color?: string }) {
  const tex = useMemo(() => getLabelTexture(text, color), [text, color]);
  return (
    <mesh position={position} rotation={[-Math.PI / 2, 0, rotationZ]} renderOrder={3}>
      <planeGeometry args={[0.42, 0.42]} />
      <meshBasicMaterial map={tex} transparent depthWrite={false} toneMapped={false} opacity={0.92} />
    </mesh>
  );
}

function BoardLabels() {
  const show = useGameStore((s) => s.settings.boardLabels);
  if (!show) return null;
  const y = 0.046;
  const edge = BOARD_HALF + FRAME_WIDTH * 0.52;
  return (
    <group name="board-labels">
      {FILES.map((file, i) => {
        const x = i - 3.5;
        return (
          <group key={file}>
            <FrameLabel text={file} position={[x, y, edge]} />
            <FrameLabel text={file} position={[x, y, -edge]} rotationZ={Math.PI} />
          </group>
        );
      })}
      {RANKS.map((rank, i) => {
        const z = 3.5 - i;
        return (
          <group key={rank}>
            <FrameLabel text={rank} position={[-edge, y, z]} />
            <FrameLabel text={rank} position={[edge, y, z]} />
          </group>
        );
      })}
    </group>
  );
}

/** The stone battlefield: textured 8x8 slab, carved frame, gold inlay and labels. */
export function BoardSurface() {
  const m = useBoardMaterials();
  const outer = FRAME_OUTER;
  return (
    <group name="board-surface">
      {/* Play surface */}
      <mesh rotation-x={-Math.PI / 2} position-y={0} receiveShadow>
        <planeGeometry args={[BOARD_HALF * 2, BOARD_HALF * 2]} />
        <primitive object={m.top} attach="material" />
      </mesh>
      {/* Slab under the tiles */}
      <mesh position-y={-0.16} receiveShadow castShadow>
        <boxGeometry args={[BOARD_HALF * 2 + 0.04, 0.3, BOARD_HALF * 2 + 0.04]} />
        <primitive object={m.slab} attach="material" />
      </mesh>

      {/* Raised carved frame */}
      <group name="board-frame">
        <mesh position={[0, -0.21, -(BOARD_HALF + FRAME_WIDTH / 2)]} castShadow receiveShadow>
          <boxGeometry args={[outer * 2, 0.5, FRAME_WIDTH]} />
          <primitive object={m.frame} attach="material" />
        </mesh>
        <mesh position={[0, -0.21, BOARD_HALF + FRAME_WIDTH / 2]} castShadow receiveShadow>
          <boxGeometry args={[outer * 2, 0.5, FRAME_WIDTH]} />
          <primitive object={m.frame} attach="material" />
        </mesh>
        <mesh position={[-(BOARD_HALF + FRAME_WIDTH / 2), -0.21, 0]} castShadow receiveShadow>
          <boxGeometry args={[FRAME_WIDTH, 0.5, BOARD_HALF * 2]} />
          <primitive object={m.frame} attach="material" />
        </mesh>
        <mesh position={[BOARD_HALF + FRAME_WIDTH / 2, -0.21, 0]} castShadow receiveShadow>
          <boxGeometry args={[FRAME_WIDTH, 0.5, BOARD_HALF * 2]} />
          <primitive object={m.frame} attach="material" />
        </mesh>
        {/* Corner plinths */}
        {[-1, 1].map((sx) =>
          [-1, 1].map((sz) => (
            <mesh key={`${sx}${sz}`} position={[sx * (BOARD_HALF + FRAME_WIDTH / 2), -0.18, sz * (BOARD_HALF + FRAME_WIDTH / 2)]} castShadow receiveShadow>
              <boxGeometry args={[FRAME_WIDTH + 0.22, 0.6, FRAME_WIDTH + 0.22]} />
              <primitive object={m.frame} attach="material" />
            </mesh>
          )),
        )}
        {/* Gold inlay lines along the inner and outer frame edges */}
        {[-1, 1].map((s) => (
          <group key={s}>
            <mesh position={[0, 0.046, s * (BOARD_HALF + 0.075)]}>
              <boxGeometry args={[BOARD_HALF * 2 + 0.1, 0.014, 0.045]} />
              <primitive object={m.gold} attach="material" />
            </mesh>
            <mesh position={[s * (BOARD_HALF + 0.075), 0.046, 0]}>
              <boxGeometry args={[0.045, 0.014, BOARD_HALF * 2 + 0.1]} />
              <primitive object={m.gold} attach="material" />
            </mesh>
            <mesh position={[0, 0.046, s * (outer - 0.085)]}>
              <boxGeometry args={[outer * 2 - 0.3, 0.014, 0.035]} />
              <primitive object={m.gold} attach="material" />
            </mesh>
            <mesh position={[s * (outer - 0.085), 0.046, 0]}>
              <boxGeometry args={[0.035, 0.014, outer * 2 - 0.3]} />
              <primitive object={m.gold} attach="material" />
            </mesh>
          </group>
        ))}
      </group>

      <BoardLabels />

      {/* Heavy plinth beneath everything */}
      <mesh position-y={-1.02} receiveShadow castShadow>
        <boxGeometry args={[outer * 2 + 1.1, 1.15, outer * 2 + 1.1]} />
        <primitive object={m.plinth} attach="material" />
      </mesh>
      <mesh position-y={-1.62} receiveShadow>
        <boxGeometry args={[outer * 2 + 1.9, 0.2, outer * 2 + 1.9]} />
        <primitive object={m.plinth} attach="material" />
      </mesh>
    </group>
  );
}

interface HighlightQuadProps {
  square: string;
  texture: THREE.Texture;
  y: number;
  size?: number;
  opacity?: number;
  color?: string;
  ref?: React.Ref<THREE.Mesh>;
}

function HighlightQuad({ square, texture, y, size = 1, opacity = 1, color = '#ffffff', ref }: HighlightQuadProps) {
  const [x, , z] = squareToWorld(square);
  return (
    <mesh ref={ref} position={[x, y, z]} rotation-x={-Math.PI / 2} renderOrder={4}>
      <planeGeometry args={[size, size]} />
      <meshBasicMaterial
        map={texture}
        color={color}
        transparent
        opacity={opacity}
        depthWrite={false}
        blending={THREE.AdditiveBlending}
        toneMapped={false}
      />
    </mesh>
  );
}

function LegalTargets() {
  const legalTargets = useGameStore((s) => s.legalTargets);
  const revision = useGameStore((s) => s.revision);
  const chess = useGameStore((s) => s.chess);
  const showHints = useGameStore((s) => s.settings.showHints);
  const group = useRef<THREE.Group>(null);

  const targets = useMemo(() => {
    return legalTargets.map((square) => {
      const occupant = chess.get(square as never) as { type: string; color: PieceColor } | undefined;
      return { square, capture: Boolean(occupant), promotion: false };
    });
  }, [legalTargets, chess, revision]);

  useFrame((state) => {
    const g = group.current;
    if (!g) return;
    const t = state.clock.elapsedTime;
    g.children.forEach((child, i) => {
      const pulse = 0.86 + 0.14 * Math.sin(t * 4.2 + i * 0.7);
      child.scale.setScalar(pulse);
      const mesh = child as THREE.Mesh;
      const mat = mesh.material as THREE.MeshBasicMaterial;
      mat.opacity = (mesh.userData.capture ? 0.95 : 0.9) * (0.82 + 0.18 * Math.sin(t * 3.6 + i * 0.5));
    });
  });

  if (!showHints || targets.length === 0) return null;
  const captureTex = getHighlightTexture('capture');
  return (
    <group ref={group} name="legal-targets">
      {targets.map((target) => {
        const [x, , z] = squareToWorld(target.square);
        if (target.capture) {
          return (
            <mesh key={target.square} position={[x, 0.012, z]} rotation-x={-Math.PI / 2} renderOrder={5} userData={{ capture: true }}>
              <planeGeometry args={[1.02, 1.02]} />
              <meshBasicMaterial
                map={captureTex}
                color="#ffd9a0"
                transparent
                opacity={0.95}
                depthWrite={false}
                blending={THREE.AdditiveBlending}
                toneMapped={false}
              />
            </mesh>
          );
        }
        return (
          <mesh key={target.square} position={[x, 0.014, z]} rotation-x={-Math.PI / 2} renderOrder={5} userData={{ capture: false }}>
            <circleGeometry args={[0.105, 28]} />
            <meshBasicMaterial
              color="#f2cf86"
              transparent
              opacity={0.9}
              depthWrite={false}
              blending={THREE.AdditiveBlending}
              toneMapped={false}
            />
          </mesh>
        );
      })}
    </group>
  );
}

function ActiveHighlights() {
  const selected = useGameStore((s) => s.selected);
  const lastMove = useGameStore((s) => s.lastMove);
  const checkSquare = useGameStore((s) => s.status.inCheck ? s.status.checkSquare : null);
  const activeSequence = useGameStore((s) => s.activeSequence);
  const showVictory = useGameStore((s) => s.showVictory);
  const selectedRef = useRef<THREE.Mesh>(null);
  const checkRef = useRef<THREE.Mesh>(null);

  useFrame((state) => {
    const t = state.clock.elapsedTime;
    if (selectedRef.current) {
      const mat = selectedRef.current.material as THREE.MeshBasicMaterial;
      mat.opacity = 0.78 + 0.2 * Math.sin(t * 4.5);
    }
    if (checkRef.current) {
      const mat = checkRef.current.material as THREE.MeshBasicMaterial;
      mat.opacity = 0.62 + 0.34 * Math.sin(t * 6.2);
      checkRef.current.scale.setScalar(1 + 0.04 * Math.sin(t * 6.2));
    }
  });

  const selectedTex = getHighlightTexture('selected');
  const lastTex = getHighlightTexture('last');
  const checkTex = getHighlightTexture('check');

  return (
    <group name="board-highlights">
      {lastMove && !activeSequence && !showVictory ? (
        <>
          <HighlightQuad square={lastMove.from} texture={lastTex} y={0.006} opacity={0.7} />
          <HighlightQuad square={lastMove.to} texture={lastTex} y={0.0065} opacity={1} />
        </>
      ) : null}
      {selected && !activeSequence ? <HighlightQuad ref={selectedRef} square={selected} texture={selectedTex} y={0.01} opacity={0.9} /> : null}
      {checkSquare && !showVictory ? <HighlightQuad ref={checkRef} square={checkSquare} texture={checkTex} y={0.009} opacity={0.8} color="#ff6a52" /> : null}
    </group>
  );
}

/**
 * Invisible pick plane above the board. Pointer rays are intersected with the
 * board plane analytically, so pieces never block clicks and drag-drop works
 * across the whole battlefield.
 */
function BoardInteraction() {
  const [hover, setHover] = useState<SquareName | null>(null);
  const dragFrom = useRef<SquareName | null>(null);
  const hoverTex = getHighlightTexture('hover');

  const squareFromEvent = useCallback((event: ThreeEvent<PointerEvent>): SquareName | null => {
    const ray = event.ray;
    if (Math.abs(ray.direction.y) < 1e-5) return null;
    const t = -ray.origin.y / ray.direction.y;
    if (t <= 0) return null;
    const x = ray.origin.x + ray.direction.x * t;
    const z = ray.origin.z + ray.direction.z * t;
    return worldToSquare(x, z);
  }, []);

  const handleDown = useCallback(
    (event: ThreeEvent<PointerEvent>) => {
      event.stopPropagation();
      if (event.button !== 0) return;
      const square = squareFromEvent(event);
      if (!square) return;
      const state = useGameStore.getState();
      if (isInputLocked(state)) return;

      // Clicking a legal target moves the selected piece immediately.
      if (state.selected && state.legalTargets.includes(square)) {
        state.attemptMove(state.selected, square);
        dragFrom.current = null;
        return;
      }
      state.selectSquare(square);
      const after = useGameStore.getState();
      dragFrom.current = after.selected === square ? square : null;
      if (after.selected === square) {
        // Lazy import avoids a circular dependency between the board and audio modules.
        void import('../audio/audio.ts').then((m) => m.audio.play('select', { volume: 0.5 }));
      }
    },
    [squareFromEvent],
  );

  const handleMove = useCallback(
    (event: ThreeEvent<PointerEvent>) => {
      const square = squareFromEvent(event);
      setHover((prev) => (prev === square ? prev : square));
    },
    [squareFromEvent],
  );

  const handleUp = useCallback(
    (event: ThreeEvent<PointerEvent>) => {
      const square = squareFromEvent(event);
      const from = dragFrom.current;
      dragFrom.current = null;
      if (!from || !square || square === from) return;
      const state = useGameStore.getState();
      if (isInputLocked(state)) return;
      if (state.selected === from && state.legalTargets.includes(square)) {
        state.attemptMove(from, square);
      }
    },
    [squareFromEvent],
  );

  const handleLeave = useCallback(() => {
    setHover(null);
    dragFrom.current = null;
  }, []);

  const hoverInfo = useMemo(() => {
    if (!hover) return null;
    const state = useGameStore.getState();
    const isTarget = state.legalTargets.includes(hover);
    const piece = state.chess.get(hover as never) as { color: PieceColor } | undefined;
    const isOwnPiece = Boolean(piece && piece.color === state.status.turn && !state.activeSequence && state.phase === 'playing');
    if (!isTarget && !isOwnPiece) return null;
    return { square: hover, isTarget };
  }, [hover]);

  return (
    <group name="board-interaction">
      {hoverInfo ? (
        <HighlightQuad
          square={hoverInfo.square}
          texture={hoverTex}
          y={0.0075}
          opacity={hoverInfo.isTarget ? 1 : 0.55}
          color={hoverInfo.isTarget ? '#ffe7b8' : '#d8d2c4'}
        />
      ) : null}
      <mesh
        position={[0, 3, 0]}
        rotation-x={-Math.PI / 2}
        onPointerDown={handleDown}
        onPointerMove={handleMove}
        onPointerUp={handleUp}
        onPointerLeave={handleLeave}
      >
        {/* Large enough that every downward camera ray reaches it, even for the near ranks. */}
        <planeGeometry args={[120, 120]} />
        <meshBasicMaterial transparent opacity={0} depthWrite={false} colorWrite={false} side={THREE.DoubleSide} />
      </mesh>
    </group>
  );
}

export function Board() {
  return (
    <group name="board">
      <BoardSurface />
      <ActiveHighlights />
      <LegalTargets />
      <BoardInteraction />
    </group>
  );
}
