import { useEffect, useMemo } from 'react';
import { useFrame } from '@react-three/fiber';
import { VfxSystem, vfx } from './vfx.ts';

/** Mounts the pooled particle/ring/sprite effects and advances them every frame. */
export function Effects() {
  const system = useMemo(() => new VfxSystem(), []);
  useEffect(() => {
    vfx.attach(system);
    return () => {
      vfx.detach(system);
    };
  }, [system]);
  useFrame((_, delta) => system.update(delta));
  return <primitive object={system.group} />;
}
