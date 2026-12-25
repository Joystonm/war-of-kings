// Lobby protocol shared by host and guest: room codes, topic layout, message shapes and parsing.
// All messages are small JSON documents on two MQTT topics per lobby:
//   wok/v1/lobby/<CODE>/room  — retained room snapshot, published by the host (seat, game id, moves)
//   wok/v1/lobby/<CODE>/ev    — fire-and-forget events (join, move, rematch, leave, resync)
import type { PieceColor } from '../game/types.ts';

export const LOBBY_PROTOCOL_VERSION = 1;
export const LOBBY_TOPIC_PREFIX = 'wok/v1/lobby';

/** Letters and digits that are easy to read out loud (no I, O, 0, 1). */
export const LOBBY_CODE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
export const LOBBY_CODE_LENGTH = 6;

export interface LobbyTopics {
  base: string;
  room: string;
  ev: string;
}

export interface RoomSnapshot {
  v: number;
  type: 'room';
  code: string;
  hostId: string;
  hostName: string;
  guestId: string | null;
  guestName: string | null;
  /** waiting = open for a guest, playing = match in progress, over = game finished, closed = host left. */
  status: 'waiting' | 'playing' | 'over' | 'closed';
  /** Increments each time a new game starts (rematch). */
  gameId: number;
  /** SAN move list of the current game, so a reconnecting client can rebuild the position. */
  moves: string[];
  /** Which colour each seat plays. Host is always White. */
  seats: { w: string; b: string | null };
  /** Rematch votes per colour for the finished game. */
  rematch: { w: boolean; b: boolean };
  updatedAt: number;
  hostSeq: number;
}

export type LobbyEvent =
  | { v: number; type: 'join'; from: string; name: string }
  | { v: number; type: 'welcome'; from: string; to: string; gameId: number; color: PieceColor }
  | { v: number; type: 'full'; from: string; to: string }
  | { v: number; type: 'move'; from: string; to: string; gameId: number; ply: number; fromSq: string; toSq: string; promotion?: string; san: string }
  | { v: number; type: 'rematch'; from: string; to: string; gameId: number }
  | { v: number; type: 'leave'; from: string; to: string }
  | { v: number; type: 'resync'; from: string; to: string }
  | { v: number; type: 'ping'; from: string; to: string };

export function lobbyTopics(code: string): LobbyTopics {
  const base = `${LOBBY_TOPIC_PREFIX}/${code}`;
  return { base, room: `${base}/room`, ev: `${base}/ev` };
}

/** Generates a random 6-character lobby code from the unambiguous alphabet. */
export function generateLobbyCode(rng: () => number = Math.random): string {
  let code = '';
  for (let i = 0; i < LOBBY_CODE_LENGTH; i += 1) {
    const idx = Math.min(LOBBY_CODE_ALPHABET.length - 1, Math.floor(rng() * LOBBY_CODE_ALPHABET.length));
    code += LOBBY_CODE_ALPHABET[idx];
  }
  return code;
}

/** Normalises user input ("ab c-d2k" → "ABCD2K"). Returns null when it cannot be a lobby code. */
export function normalizeLobbyCode(input: string): string | null {
  if (typeof input !== 'string') return null;
  const cleaned = input
    .toUpperCase()
    .replace(/[\s\-_.]/g, '')
    // Common look-alike corrections (people type 0/O and 1/I from habit).
    .replace(/0/g, 'O')
    .replace(/1/g, 'I');
  // Map look-alikes onto the alphabet only when the letter itself is not in it.
  let mapped = '';
  for (const ch of cleaned) {
    if (LOBBY_CODE_ALPHABET.includes(ch)) mapped += ch;
    else if (ch === 'O') mapped += 'Q';
    else if (ch === 'I') mapped += 'J';
    else return null;
  }
  return mapped.length === LOBBY_CODE_LENGTH ? mapped : null;
}

/** True when `code` is already a well-formed lobby code. */
export function isValidLobbyCode(code: string): boolean {
  return typeof code === 'string' && code.length === LOBBY_CODE_LENGTH && [...code].every((ch) => LOBBY_CODE_ALPHABET.includes(ch));
}

/**
 * Decides what to do with an incoming `move` event. `localLength` is how many moves the receiver has
 * applied so far; `ply` is the sender's move count *after* the move (1-based), so the next move the
 * receiver expects always carries `ply === localLength + 1`.
 *   - 'duplicate': already applied (or a retried publish) → ignore
 *   - 'apply': exactly the next move → apply it
 *   - 'gap': something was missed → ask for a resync
 */
export type MovePlyVerdict = 'duplicate' | 'apply' | 'gap';

export function classifyMovePly(localLength: number, ply: number): MovePlyVerdict {
  if (!Number.isFinite(ply)) return 'gap';
  const expected = localLength + 1;
  if (ply < expected) return 'duplicate';
  if (ply > expected) return 'gap';
  return 'apply';
}

export function randomId(rng: () => number = Math.random): string {
  const alphabet = 'abcdefghijklmnopqrstuvwxyz0123456789';
  let id = '';
  for (let i = 0; i < 12; i += 1) id += alphabet[Math.min(alphabet.length - 1, Math.floor(rng() * alphabet.length))];
  return id;
}

/** Cleans a display name: no control characters, trimmed, 1–16 characters, fallback "Commander". */
export function sanitizeName(name: string | null | undefined): string {
  if (typeof name !== 'string') return 'Commander';
  // eslint-disable-next-line no-control-regex
  const clean = name.replace(/[\u0000-\u001f\u007f]/g, '').replace(/\s+/g, ' ').trim().slice(0, 16);
  return clean || 'Commander';
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isStringArray(value: unknown): value is string[] {
  return Array.isArray(value) && value.every((v) => typeof v === 'string');
}

export function parseRoomSnapshot(text: string): RoomSnapshot | null {
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    return null;
  }
  if (!isRecord(raw) || raw.type !== 'room' || raw.v !== LOBBY_PROTOCOL_VERSION) return null;
  if (typeof raw.code !== 'string' || typeof raw.hostId !== 'string' || typeof raw.hostName !== 'string') return null;
  const status = raw.status;
  if (status !== 'waiting' && status !== 'playing' && status !== 'over' && status !== 'closed') return null;
  const guestId = typeof raw.guestId === 'string' ? raw.guestId : null;
  const guestName = typeof raw.guestName === 'string' ? raw.guestName : null;
  const seatsRaw = isRecord(raw.seats) ? raw.seats : null;
  const rematchRaw = isRecord(raw.rematch) ? raw.rematch : null;
  const moves = isStringArray(raw.moves) ? raw.moves.slice(0, 600) : [];
  return {
    v: LOBBY_PROTOCOL_VERSION,
    type: 'room',
    code: raw.code,
    hostId: raw.hostId,
    hostName: raw.hostName,
    guestId,
    guestName,
    status,
    gameId: typeof raw.gameId === 'number' && Number.isFinite(raw.gameId) ? raw.gameId : 0,
    moves,
    seats: { w: seatsRaw && typeof seatsRaw.w === 'string' ? seatsRaw.w : raw.hostId, b: seatsRaw && typeof seatsRaw.b === 'string' ? seatsRaw.b : guestId },
    rematch: { w: Boolean(rematchRaw && rematchRaw.w), b: Boolean(rematchRaw && rematchRaw.b) },
    updatedAt: typeof raw.updatedAt === 'number' ? raw.updatedAt : 0,
    hostSeq: typeof raw.hostSeq === 'number' ? raw.hostSeq : 0,
  };
}

export function parseLobbyEvent(text: string): LobbyEvent | null {
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    return null;
  }
  if (!isRecord(raw) || raw.v !== LOBBY_PROTOCOL_VERSION || typeof raw.type !== 'string' || typeof raw.from !== 'string') return null;
  switch (raw.type) {
    case 'join':
      if (typeof raw.name !== 'string') return null;
      return { v: LOBBY_PROTOCOL_VERSION, type: 'join', from: raw.from, name: raw.name.slice(0, 16) };
    case 'welcome':
      if (typeof raw.to !== 'string' || typeof raw.gameId !== 'number') return null;
      return { v: LOBBY_PROTOCOL_VERSION, type: 'welcome', from: raw.from, to: raw.to, gameId: raw.gameId, color: raw.color === 'w' ? 'w' : 'b' };
    case 'full':
      if (typeof raw.to !== 'string') return null;
      return { v: LOBBY_PROTOCOL_VERSION, type: 'full', from: raw.from, to: raw.to };
    case 'move':
      if (
        typeof raw.to !== 'string' ||
        typeof raw.gameId !== 'number' ||
        typeof raw.ply !== 'number' ||
        typeof raw.fromSq !== 'string' ||
        typeof raw.toSq !== 'string' ||
        typeof raw.san !== 'string'
      ) {
        return null;
      }
      return {
        v: LOBBY_PROTOCOL_VERSION,
        type: 'move',
        from: raw.from,
        to: raw.to,
        gameId: raw.gameId,
        ply: raw.ply,
        fromSq: raw.fromSq,
        toSq: raw.toSq,
        ...(typeof raw.promotion === 'string' ? { promotion: raw.promotion } : {}),
        san: raw.san.slice(0, 12),
      };
    case 'rematch':
      if (typeof raw.to !== 'string' || typeof raw.gameId !== 'number') return null;
      return { v: LOBBY_PROTOCOL_VERSION, type: 'rematch', from: raw.from, to: raw.to, gameId: raw.gameId };
    case 'leave':
      if (typeof raw.to !== 'string') return null;
      return { v: LOBBY_PROTOCOL_VERSION, type: 'leave', from: raw.from, to: raw.to };
    case 'resync':
      if (typeof raw.to !== 'string') return null;
      return { v: LOBBY_PROTOCOL_VERSION, type: 'resync', from: raw.from, to: raw.to };
    case 'ping':
      if (typeof raw.to !== 'string') return null;
      return { v: LOBBY_PROTOCOL_VERSION, type: 'ping', from: raw.from, to: raw.to };
    default:
      return null;
  }
}
