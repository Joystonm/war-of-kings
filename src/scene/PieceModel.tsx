import { useEffect, useMemo, useRef, useState, type RefObject } from 'react';
import * as THREE from 'three';
import type { PieceColor, PieceType } from '../game/types.ts';
import {
  applyInstanceOpacity,
  createPieceInstance,
  disposeInstance,
  getCachedModel,
  loadPieceModel,
  type LoadedPieceModel,
  type PieceInstance,
} from './modelLoader.ts';
import { createPieceAnimator, type PieceAnimator } from './pieceAnimator.ts';

interface PieceModelProps {
  type: PieceType;
  color: PieceColor;
  /** Ghosts are driven imperatively by BattleDirector every frame. */
  ghost?: boolean;
  opacity?: number;
  groupRef?: RefObject<THREE.Group | null>;
  /** Receives the skeletal animator for this instance (null for unrigged placeholders). */
  animatorRef?: RefObject<PieceAnimator | null>;
  rotationOrder?: THREE.EulerOrder;
}

/**
 * Renders one piece instance from the cached Tripo3D model (or its temporary
 * stand-in). Each instance owns cloned materials and its own skeleton clone
 * plus animation mixer, so army tinting, opacity and limb motion never leak
 * between pieces.
 */
export function PieceModel({ type, color, ghost = false, opacity = 1, groupRef, animatorRef, rotationOrder }: PieceModelProps) {
  const [loaded, setLoaded] = useState<LoadedPieceModel | null>(() => getCachedModel(type));
  const localRef = useRef<THREE.Group | null>(null);

  useEffect(() => {
    let alive = true;
    if (!getCachedModel(type)) {
      loadPieceModel(type).then((model) => {
        if (alive) setLoaded(model);
      });
    } else {
      setLoaded(getCachedModel(type));
    }
    return () => {
      alive = false;
    };
  }, [type]);

  const instance: PieceInstance | null = useMemo(() => {
    if (!loaded) return null;
    return createPieceInstance(loaded, color, { ghost });
  }, [loaded, color, ghost]);

  useEffect(() => {
    return () => {
      if (instance) disposeInstance(instance);
    };
  }, [instance]);

  // One mixer per instance, bound to this clone's own skeleton.
  const animator: PieceAnimator | null = useMemo(() => {
    if (!instance || !loaded || loaded.clips.length === 0) return null;
    return createPieceAnimator(instance.group, loaded.clips);
  }, [instance, loaded]);

  useEffect(() => {
    if (!animatorRef) return;
    animatorRef.current = animator;
    return () => {
      if (animatorRef.current === animator) animatorRef.current = null;
    };
  }, [animator, animatorRef]);

  useEffect(() => {
    return () => {
      animator?.dispose();
    };
  }, [animator]);

  useEffect(() => {
    if (!instance) return;
    if (ghost) {
      for (const m of instance.materials) m.opacity = opacity;
    } else {
      applyInstanceOpacity(instance, opacity);
    }
  }, [instance, ghost, opacity]);

  useEffect(() => {
    const group = instance?.group;
    if (!group) return;
    if (rotationOrder) group.rotation.order = rotationOrder;
    if (groupRef) groupRef.current = group;
    if (localRef.current) localRef.current = group;
  }, [instance, rotationOrder, groupRef]);

  if (!instance) return null;
  return <primitive object={instance.group} />;
}
