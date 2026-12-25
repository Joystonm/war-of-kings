import { useMemo, useRef } from 'react';
import * as THREE from 'three';
import { useFrame } from '@react-three/fiber';
import { useGameStore } from '../game/gameState.ts';
import type { PieceOnBoard, SquareName } from '../game/types.ts';
import { getPieces } from '../game/chessEngine.ts';
import { baseHeading, squareToWorld } from '../utils/boardCoordinates.ts';
import { PIECE_ASSETS } from './assetManifest.ts';
import type { PieceAnimator } from './pieceAnimator.ts';
import { PieceModel } from './PieceModel.tsx';

const TEAM_RING_COLOR: Record<'w' | 'b', string> = {
  w: '#f0d48a',
  b: '#e0503a',
};

interface PieceViewProps {
  piece: PieceOnBoard;
  selected: boolean;
  interactive: boolean;
}

function PieceView({ piece, selected, interactive }: PieceViewProps) {
  const group = useRef<THREE.Group>(null);
  const ring = useRef<THREE.Mesh>(null);
  const animator = useRef<PieceAnimator | null>(null);
  const [x, , z] = squareToWorld(piece.square);
  const spec = PIECE_ASSETS[piece.type];
  const ringInner = Math.max(0.27, spec.radius * 0.86);
  const ringOuter = ringInner + 0.065;

  useFrame((state, delta) => {
    // Every unit on the board is alive: the Tripo3D idle clip (breathing, weight shifts) is
    // scrubbed from the shared clock, with a per-square phase so neighbours never sway in unison.
    const anim = animator.current;
    if (anim) anim.idle(state.clock.elapsedTime, x * 3.1 + z * 1.7 + (piece.color === 'w' ? 0 : 2.3));
    const g = group.current;
    if (!g) return;
    if (selected) {
      // A gentle lift and breathing bob marks the chosen warrior.
      const t = state.clock.elapsedTime;
      const targetY = 0.055 + 0.03 * Math.sin(t * 3.4);
      g.position.y = THREE.MathUtils.damp(g.position.y, targetY, 10, delta);
      g.rotation.y = THREE.MathUtils.damp(g.rotation.y, baseHeading(piece.color) + 0.16 * Math.sin(t * 1.6), 6, delta);
    } else if (g.position.y !== 0) {
      g.position.y = THREE.MathUtils.damp(g.position.y, 0, 12, delta);
      g.rotation.y = THREE.MathUtils.damp(g.rotation.y, baseHeading(piece.color), 8, delta);
    }
    if (ring.current) {
      const mat = ring.current.material as THREE.MeshBasicMaterial;
      const pulse = selected ? 0.95 : 0.5;
      mat.opacity = THREE.MathUtils.damp(mat.opacity, pulse, 8, delta);
      const s = selected ? 1.06 + 0.03 * Math.sin(state.clock.elapsedTime * 4) : 1;
      ring.current.scale.setScalar(THREE.MathUtils.damp(ring.current.scale.x, s, 10, delta));
    }
  });

  return (
    <group position={[x, 0, z]}>
      <mesh ref={ring} rotation-x={-Math.PI / 2} position-y={0.012} renderOrder={2}>
        <ringGeometry args={[ringInner, ringOuter, 44]} />
        <meshBasicMaterial
          color={TEAM_RING_COLOR[piece.color]}
          transparent
          opacity={0.5}
          depthWrite={false}
          blending={THREE.AdditiveBlending}
          toneMapped={false}
        />
      </mesh>
      <mesh rotation-x={-Math.PI / 2} position-y={0.008} renderOrder={1}>
        <circleGeometry args={[ringInner + 0.02, 36]} />
        <meshBasicMaterial
          color={piece.color === 'w' ? '#c9a45c' : '#8e2a24'}
          transparent
          opacity={0.16}
          depthWrite={false}
          blending={THREE.AdditiveBlending}
          toneMapped={false}
        />
      </mesh>
      <group ref={group} position={[0, 0, 0]} rotation={[0, baseHeading(piece.color), 0]}>
        <PieceModel type={piece.type} color={piece.color} animatorRef={animator} />
      </group>
      {interactive ? null : null}
    </group>
  );
}

/**
 * Renders every piece currently on the board according to chess.js.
 * While a battle sequence plays, the engine's copies of the animated attacker,
 * castling rook and defeated king are hidden here because BattleDirector
 * renders their moving counterparts.
 */
export function PieceLayer() {
  const revision = useGameStore((s) => s.revision);
  const chess = useGameStore((s) => s.chess);
  const selected = useGameStore((s) => s.selected);
  const activeSequence = useGameStore((s) => s.activeSequence);
  const phase = useGameStore((s) => s.phase);

  const pieces = useMemo(() => getPieces(chess), [chess, revision]);

  const hidden = useMemo(() => {
    const set = new Set<SquareName>();
    if (!activeSequence) return set;
    set.add(activeSequence.move.to);
    if (activeSequence.secondary) set.add(activeSequence.secondary.to);
    if (activeSequence.checkmate) set.add(activeSequence.checkmate.kingSquare as SquareName);
    return set;
  }, [activeSequence]);

  return (
    <group name="piece-layer">
      {pieces
        .filter((p) => !hidden.has(p.square))
        .map((piece) => (
          <PieceView
            key={`${piece.color}${piece.type}-${piece.square}`}
            piece={piece}
            selected={selected === piece.square}
            interactive={phase === 'playing'}
          />
        ))}
    </group>
  );
}
