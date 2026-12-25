// Web Worker entry for the Solo-mode chess bot. Bundled separately to
// dist/assets/engine.worker.js (IIFE) so the search never blocks the render loop.
import { chooseMove, type BotMove } from './chessBot.ts';
import type { BotLevel } from '../game/types.ts';

interface ThinkRequest {
  id: number;
  fen: string;
  level: BotLevel;
  seed?: number;
  timeMs?: number;
}

interface ThinkResponse {
  id: number;
  move?: BotMove | null;
  error?: string;
}

const scope = self as unknown as {
  onmessage: ((event: MessageEvent<ThinkRequest>) => void) | null;
  postMessage: (message: ThinkResponse) => void;
};

scope.onmessage = (event) => {
  const req = event.data;
  if (!req || typeof req.fen !== 'string') return;
  try {
    const move = chooseMove(req.fen, { level: req.level, seed: req.seed, timeMs: req.timeMs });
    scope.postMessage({ id: req.id, move });
  } catch (error) {
    scope.postMessage({ id: req.id, error: error instanceof Error ? error.message : String(error) });
  }
};
