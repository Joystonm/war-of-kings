import { Suspense, useRef, useState } from 'react';
import * as THREE from 'three';
import { Canvas, useFrame } from '@react-three/fiber';
import { useGameStore } from '../game/gameState.ts';
import { BattleDirector } from './BattleDirector.tsx';
import { Board } from './Board.tsx';
import { CameraRig, MENU_CAMERA_START } from './CameraRig.tsx';
import { Effects } from './Effects.tsx';
import { Environment } from './Environment.tsx';
import { PieceLayer } from './PieceLayer.tsx';

/**
 * Watches frame rate and steps quality down on slower machines (high → medium → low).
 * Disable with ?noadapt in the URL (used for deterministic screenshot capture).
 */
function PerformanceGovernor() {
  const acc = useRef({ frames: 0, time: 0 });
  const disabled = typeof window !== 'undefined' && new URLSearchParams(window.location.search).has('noadapt');
  useFrame((_, delta) => {
    if (disabled) return;
    const a = acc.current;
    a.time += Math.min(delta, 0.25);
    a.frames += 1;
    if (a.time < 2.5) return;
    const fps = a.frames / a.time;
    a.frames = 0;
    a.time = 0;
    if (typeof document !== 'undefined' && document.visibilityState !== 'visible') return;
    const state = useGameStore.getState();
    if (fps < 34 && state.settings.quality === 'high') state.setSetting('quality', 'medium');
    else if (fps < 26 && state.settings.quality === 'medium') state.setSetting('quality', 'low');
  });
  return null;
}

function Scene() {
  return (
    <>
      <CameraRig />
      <Environment />
      <Board />
      <PieceLayer />
      <BattleDirector />
      <Effects />
      <PerformanceGovernor />
    </>
  );
}

/** Full-viewport WebGL canvas. It stays mounted behind every menu and overlay. */
export function GameCanvas() {
  const quality = useGameStore((s) => s.settings.quality);
  const [contextLost, setContextLost] = useState(false);
  const dpr: [number, number] = quality === 'high' ? [1, 2] : quality === 'medium' ? [1, 1.5] : [0.75, 1];

  return (
    <div className="canvas-wrap" aria-hidden="true">
      <Canvas
        shadows={quality === 'low' ? false : 'soft'}
        dpr={dpr}
        gl={{ antialias: quality !== 'low', powerPreference: 'high-performance', alpha: false, stencil: false }}
        camera={{ fov: 36, near: 0.1, far: 260, position: [MENU_CAMERA_START.x, MENU_CAMERA_START.y, MENU_CAMERA_START.z] }}
        onCreated={({ gl }) => {
          gl.toneMapping = THREE.ACESFilmicToneMapping;
          gl.toneMappingExposure = 1.12;
          gl.outputColorSpace = THREE.SRGBColorSpace;
          gl.domElement.addEventListener('webglcontextlost', (event) => {
            event.preventDefault();
            setContextLost(true);
          });
          gl.domElement.addEventListener('webglcontextrestored', () => setContextLost(false));
          (window as unknown as { __WOK_CANVAS_READY?: boolean }).__WOK_CANVAS_READY = true;
        }}
      >
        <Suspense fallback={null}>
          <Scene />
        </Suspense>
      </Canvas>
      {contextLost ? (
        <div className="context-lost" role="alert">
          <div>
            <h2>The battlefield has gone dark</h2>
            <p>The graphics context was lost. Reload to return to the war.</p>
            <button type="button" className="btn btn-gold" onClick={() => window.location.reload()}>
              Reload
            </button>
          </div>
        </div>
      ) : null}
    </div>
  );
}
