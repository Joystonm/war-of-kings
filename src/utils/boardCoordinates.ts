export const FILES = ['a', 'b', 'c', 'd', 'e', 'f', 'g', 'h'] as const;
export const RANKS = ['1', '2', '3', '4', '5', '6', '7', '8'] as const;

/** Board surface sits at y = 0. Squares are 1 world unit wide. */
export const BOARD_TOP = 0;
export const SQUARE_SIZE = 1;

export interface BoardPoint {
  x: number;
  z: number;
}

export function isSquareName(value: string): boolean {
  return /^[a-h][1-8]$/.test(value);
}

export function fileIndex(square: string): number {
  return square.charCodeAt(0) - 97;
}

export function rankIndex(square: string): number {
  return Number(square[1]) - 1;
}

/**
 * Algebraic -> Three.js world coordinates.
 * a1 is bottom-left from White's perspective: x = -3.5, z = +3.5.
 * White sits at +z and faces -z; Black sits at -z and faces +z.
 */
export function squareToWorld(square: string, y = BOARD_TOP): [number, number, number] {
  return [fileIndex(square) - 3.5, y, 3.5 - rankIndex(square)];
}

export function squareToBoardPoint(square: string): BoardPoint {
  return { x: fileIndex(square) - 3.5, z: 3.5 - rankIndex(square) };
}

export function boardPointToWorld(point: BoardPoint, y = BOARD_TOP): [number, number, number] {
  return [point.x, y, point.z];
}

export function worldToSquare(x: number, z: number): string | null {
  const file = Math.round(x + 3.5);
  const rank = Math.round(3.5 - z);
  if (file < 0 || file > 7 || rank < 0 || rank > 7) return null;
  return `${FILES[file]}${rank + 1}`;
}

/** a1 is a dark square in standard chess: even (file + rank) => dark. */
export function isDarkSquare(square: string): boolean {
  return (fileIndex(square) + rankIndex(square)) % 2 === 0;
}

export function isLightSquare(square: string): boolean {
  return !isDarkSquare(square);
}

export function baseHeading(color: 'w' | 'b'): number {
  // Model local forward is +Z. White faces -Z, Black faces +Z.
  return color === 'w' ? Math.PI : 0;
}

export function headingToward(from: BoardPoint, to: BoardPoint): number {
  return Math.atan2(to.x - from.x, to.z - from.z);
}

export function pointDistance(a: BoardPoint, b: BoardPoint): number {
  return Math.hypot(b.x - a.x, b.z - a.z);
}

export function lerpPoint(a: BoardPoint, b: BoardPoint, t: number): BoardPoint {
  return { x: a.x + (b.x - a.x) * t, z: a.z + (b.z - a.z) * t };
}

/**
 * The exact L-shaped path of a knight's move: two squares along the longer axis,
 * then one square along the shorter axis. Returned points include both endpoints.
 */
export function knightPath(from: BoardPoint, to: BoardPoint): BoardPoint[] {
  const dx = to.x - from.x;
  const dz = to.z - from.z;
  if (Math.abs(dx) === 2 && Math.abs(dz) === 1) {
    return [from, { x: from.x + Math.sign(dx) * 2, z: from.z }, to];
  }
  if (Math.abs(dz) === 2 && Math.abs(dx) === 1) {
    return [from, { x: from.x, z: from.z + Math.sign(dz) * 2 }, to];
  }
  return [from, to];
}

/** Sample a multi-segment path by normalized progress 0..1. */
export function samplePolyline(points: BoardPoint[], t: number): { point: BoardPoint; heading: number } {
  if (points.length === 0) return { point: { x: 0, z: 0 }, heading: 0 };
  if (points.length === 1) return { point: points[0], heading: 0 };
  const lengths: number[] = [];
  let total = 0;
  for (let i = 1; i < points.length; i += 1) {
    const len = pointDistance(points[i - 1], points[i]);
    lengths.push(len);
    total += len;
  }
  if (total === 0) return { point: points[0], heading: 0 };
  const target = Math.max(0, Math.min(1, t)) * total;
  let traversed = 0;
  for (let i = 0; i < lengths.length; i += 1) {
    const len = lengths[i];
    if (target <= traversed + len || i === lengths.length - 1) {
      const local = len === 0 ? 0 : (target - traversed) / len;
      const a = points[i];
      const b = points[i + 1];
      return {
        point: { x: a.x + (b.x - a.x) * local, z: a.z + (b.z - a.z) * local },
        heading: Math.atan2(b.x - a.x, b.z - a.z),
      };
    }
    traversed += len;
  }
  return { point: points[points.length - 1], heading: 0 };
}

export function squareColorForIndex(file: number, rank: number): 'light' | 'dark' {
  return (file + rank) % 2 === 0 ? 'dark' : 'light';
}
