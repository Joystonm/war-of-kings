import { useEffect, useState } from 'react';
import { PIECE_NAMES, type PieceType } from '../game/types.ts';
import { PIECE_ORDER } from './assetManifest.ts';
import { loadAllPieceModels } from './modelLoader.ts';

export interface AssetLoadStatus {
  ready: boolean;
  loaded: number;
  total: number;
  current: string;
  glbCount: number;
  placeholderCount: number;
  failed: string[];
}

/** Loads all six piece models once at startup and reports progress for the loading screen. */
export function useAssetPreloader(): AssetLoadStatus {
  const [status, setStatus] = useState<AssetLoadStatus>({
    ready: false,
    loaded: 0,
    total: PIECE_ORDER.length,
    current: 'Marshalling the armies',
    glbCount: 0,
    placeholderCount: 0,
    failed: [],
  });

  useEffect(() => {
    let alive = true;
    let glbCount = 0;
    let placeholderCount = 0;
    loadAllPieceModels((loaded, total, type: PieceType, source) => {
      if (!alive) return;
      if (source === 'glb') glbCount += 1;
      else placeholderCount += 1;
      setStatus({
        ready: loaded >= total,
        loaded,
        total,
        current: `Summoning ${PIECE_NAMES[type]}`,
        glbCount,
        placeholderCount,
        failed: [],
      });
    })
      .then((models) => {
        if (!alive) return;
        const failed: string[] = [];
        for (const model of Object.values(models)) {
          if (model.error) failed.push(model.spec.slug);
        }
        setStatus((prev) => ({ ...prev, ready: true, loaded: prev.total, failed, current: 'Ready' }));
      })
      .catch(() => {
        if (!alive) return;
        setStatus((prev) => ({ ...prev, ready: true, failed: ['unknown'] }));
      });
    return () => {
      alive = false;
    };
  }, []);

  return status;
}
