// Client for the Solo-mode bot. Runs the search in a Web Worker when available and falls back to
// a short main-thread search (after yielding a frame) if the worker cannot be created or fails.
import { BOT_LEVELS, chooseMove, type BotMove } from './chessBot.ts';
import type { BotLevel } from '../game/types.ts';

export interface ThinkOptions {
  level: BotLevel;
  timeMs?: number;
  seed?: number;
}

interface WorkerReply {
  id: number;
  move?: BotMove | null;
  error?: string;
}

/** Time cap for the main-thread fallback, so a missing worker can never freeze the UI for long. */
const FALLBACK_TIME_MS = 650;

function defaultWorkerUrl(): string {
  const override = (globalThis as { __WOK_BOT_WORKER__?: unknown }).__WOK_BOT_WORKER__;
  if (typeof override === 'string' && override) return override;
  try {
    return new URL('assets/engine.worker.js', document.baseURI).href;
  } catch {
    return '/assets/engine.worker.js';
  }
}

function randomSeed(): number {
  return (Date.now() ^ Math.floor(Math.random() * 0xffffffff)) >>> 0;
}

export class BotClient {
  private worker: Worker | null = null;
  private readonly url: string;
  private pending = new Map<number, { resolve: (move: BotMove | null) => void; reject: (error: Error) => void }>();
  private seq = 0;
  private broken = false;

  constructor(url?: string) {
    this.url = url ?? defaultWorkerUrl();
    this.spawn();
  }

  /** True while the search runs off the main thread. */
  get usesWorker(): boolean {
    return Boolean(this.worker);
  }

  private spawn(): void {
    if (this.broken || typeof Worker === 'undefined') return;
    try {
      const worker = new Worker(this.url);
      worker.onmessage = (event: MessageEvent<WorkerReply>) => {
        const reply = event.data;
        if (!reply || typeof reply.id !== 'number') return;
        const waiter = this.pending.get(reply.id);
        if (!waiter) return;
        this.pending.delete(reply.id);
        if (reply.error) waiter.reject(new Error(reply.error));
        else waiter.resolve(reply.move ?? null);
      };
      worker.onerror = () => {
        this.broken = true;
        try {
          worker.terminate();
        } catch {
          // already gone
        }
        this.worker = null;
        const waiters = [...this.pending.values()];
        this.pending.clear();
        for (const waiter of waiters) waiter.reject(new Error('bot worker failed'));
      };
      this.worker = worker;
    } catch {
      this.broken = true;
      this.worker = null;
    }
  }

  think(fen: string, opts: ThinkOptions): Promise<BotMove | null> {
    const worker = this.worker;
    if (!worker) return this.thinkOnMainThread(fen, opts);
    return new Promise<BotMove | null>((resolve, reject) => {
      const id = (this.seq += 1);
      this.pending.set(id, { resolve, reject });
      try {
        worker.postMessage({ id, fen, level: opts.level, seed: opts.seed ?? randomSeed(), timeMs: opts.timeMs });
      } catch (error) {
        this.pending.delete(id);
        reject(error instanceof Error ? error : new Error(String(error)));
      }
    }).catch(() => this.thinkOnMainThread(fen, opts));
  }

  private thinkOnMainThread(fen: string, opts: ThinkOptions): Promise<BotMove | null> {
    const cap = Math.min(opts.timeMs ?? BOT_LEVELS[opts.level].timeMs, FALLBACK_TIME_MS);
    return new Promise((resolve) => {
      // Yield first so React can paint the "thinking" state before the synchronous search starts.
      setTimeout(() => {
        try {
          resolve(chooseMove(fen, { level: opts.level, seed: opts.seed ?? randomSeed(), timeMs: cap }));
        } catch {
          resolve(null);
        }
      }, 30);
    });
  }

  dispose(): void {
    try {
      this.worker?.terminate();
    } catch {
      // already gone
    }
    this.worker = null;
    this.pending.clear();
  }
}
