import test from 'node:test';
import assert from 'node:assert/strict';
import { Chess } from 'chess.js';
import {
  BOT_LEVELS,
  BOT_LEVEL_ORDER,
  chooseMove,
  evaluatePosition,
  mulberry32,
  squareIndex,
  squareName,
  type BotLevel,
} from '../src/engine/chessBot.ts';

const START = 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1';
// Fool's mate: White is checkmated.
const FOOLS_MATE = 'rnb1kbnr/pppp1ppp/8/4p3/6Pq/5P2/PPPPP2P/RNBQKBNR w KQkq - 1 3';
// Black to move, stalemated.
const STALEMATE = '7k/5Q2/6K1/8/8/8/8/8 b - - 0 1';
// White: Ra8 is mate (Black king g8 boxed in by its own pawns).
const MATE_IN_1_W = '6k1/5ppp/8/8/8/8/8/R5K1 w - - 0 1';
// Black: Ra1 is mate (White king g1 boxed in by its own pawns).
const MATE_IN_1_B = 'r5k1/5ppp/8/8/8/8/5PPP/6K1 b - - 0 1';
// Black queen on d5 is en prise to the e4 pawn.
const HANGING_QUEEN = '4k3/8/8/3q4/4P3/8/8/4K3 w - - 0 1';
// Black rook on d4 is free for the f3 knight.
const HANGING_ROOK = '4k3/8/8/8/3r4/5N2/8/4K3 w - - 0 1';
// White pawn on b7 can promote — and the black rook on a7 attacks it, so it must promote now.
const PROMOTION = '4k3/rP6/8/8/8/8/8/4K3 w - - 0 1';

function isLegal(fen: string, san: string): boolean {
  const chess = new Chess(fen);
  try {
    return Boolean(chess.move(san));
  } catch {
    return false;
  }
}

test('bot levels: low, medium and expert exist in ascending strength', () => {
  assert.deepEqual(BOT_LEVEL_ORDER, ['low', 'medium', 'expert']);
  assert.ok(BOT_LEVELS.low.maxDepth < BOT_LEVELS.medium.maxDepth);
  assert.ok(BOT_LEVELS.medium.maxDepth < BOT_LEVELS.expert.maxDepth);
  assert.ok(BOT_LEVELS.low.noise > BOT_LEVELS.medium.noise);
  assert.equal(BOT_LEVELS.expert.noise, 0);
  assert.ok(BOT_LEVELS.low.blunder > 0.1);
  assert.equal(BOT_LEVELS.medium.blunder, 0);
  assert.equal(BOT_LEVELS.expert.blunder, 0);
  assert.equal(BOT_LEVELS.low.quiescence, false);
  assert.equal(BOT_LEVELS.medium.quiescence, true);
  for (const level of BOT_LEVEL_ORDER) {
    assert.ok(BOT_LEVELS[level].label.length > 0);
    assert.ok(BOT_LEVELS[level].thinkMs > 0);
  }
});

test('square helpers round-trip on the 0x88 board', () => {
  assert.equal(squareName(squareIndex('a8')), 'a8');
  assert.equal(squareName(squareIndex('h1')), 'h1');
  assert.equal(squareName(squareIndex('e4')), 'e4');
  assert.equal(squareIndex('a8'), 0);
  assert.equal(squareIndex('h1'), 119);
  assert.equal(squareIndex('e2') - squareIndex('e4'), 32); // two ranks = 0x20 apart
});

test('chooseMove returns null when the game is already over', () => {
  assert.equal(chooseMove(FOOLS_MATE, { level: 'expert' }), null);
  assert.equal(chooseMove(STALEMATE, { level: 'expert' }), null);
  assert.equal(chooseMove(STALEMATE, { level: 'low', seed: 1 }), null);
});

test('every level returns a legal move from the starting position', () => {
  for (const level of BOT_LEVEL_ORDER) {
    for (let seed = 1; seed <= 5; seed += 1) {
      const move = chooseMove(START, { level, seed });
      assert.ok(move, `${level} should find a move`);
      assert.ok(isLegal(START, move.san), `${level} played an illegal move: ${move.san}`);
      const chess = new Chess(START);
      const made = chess.move(move.san);
      assert.equal(made.from, move.from);
      assert.equal(made.to, move.to);
      assert.ok(move.timeMs >= 0);
    }
  }
});

test('medium and expert take a free queen', () => {
  for (const level of ['medium', 'expert'] as BotLevel[]) {
    for (let seed = 1; seed <= 4; seed += 1) {
      const move = chooseMove(HANGING_QUEEN, { level, seed });
      assert.equal(move?.san, 'exd5', `${level} seed ${seed} should take the queen, got ${move?.san}`);
    }
  }
});

test('expert takes a free rook and values it as a big gain', () => {
  const move = chooseMove(HANGING_ROOK, { level: 'expert', seed: 1 });
  assert.equal(move?.san, 'Nxd4');
  assert.ok((move?.score ?? 0) > 300, `score ${move?.score} should reflect a won rook`);
});

test('medium and expert find mate in one for either colour', () => {
  for (const level of ['medium', 'expert'] as BotLevel[]) {
    for (let seed = 1; seed <= 3; seed += 1) {
      const white = chooseMove(MATE_IN_1_W, { level, seed });
      assert.equal(white?.san, 'Ra8#', `${level} should find Ra8#, got ${white?.san}`);
      assert.ok((white?.score ?? 0) > 90000, 'a mate score should dominate material');
      const black = chooseMove(MATE_IN_1_B, { level, seed });
      assert.equal(black?.san, 'Ra1#', `${level} should find Ra1#, got ${black?.san}`);
    }
  }
});

test('expert promotes a pawn to a queen', () => {
  const move = chooseMove(PROMOTION, { level: 'expert', seed: 1 });
  assert.equal(move?.san, 'b8=Q+');
  assert.equal(move?.promotion, 'q');
  for (let seed = 1; seed <= 3; seed += 1) {
    const medium = chooseMove(PROMOTION, { level: 'medium', seed });
    assert.equal(medium?.promotion, 'q', `medium seed ${seed} should promote: ${medium?.san}`);
  }
});

test('expert searches deeper than medium, and honours a short time budget', () => {
  const expert = chooseMove(START, { level: 'expert', seed: 1, timeMs: 250 });
  assert.ok(expert);
  assert.ok((expert?.depth ?? 0) >= 2, `expert depth ${expert?.depth}`);
  assert.ok((expert?.timeMs ?? 0) < 250 + 400, `expert overran its budget: ${expert?.timeMs} ms`);
  const medium = chooseMove(START, { level: 'medium', seed: 1 });
  assert.ok((medium?.depth ?? 0) <= BOT_LEVELS.medium.maxDepth);
  const low = chooseMove(START, { level: 'low', seed: 1 });
  assert.ok((low?.depth ?? 0) <= BOT_LEVELS.low.maxDepth);
});

test('low plays with noise and sometimes blunders, medium is consistent', () => {
  // The hanging queen is the only sensible move; medium always takes it, low often does not.
  let lowMisses = 0;
  let mediumMisses = 0;
  for (let seed = 1; seed <= 30; seed += 1) {
    if (chooseMove(HANGING_QUEEN, { level: 'low', seed })?.san !== 'exd5') lowMisses += 1;
    if (chooseMove(HANGING_QUEEN, { level: 'medium', seed })?.san !== 'exd5') mediumMisses += 1;
  }
  assert.ok(lowMisses >= 5, `low should miss the queen sometimes (missed ${lowMisses}/30)`);
  assert.equal(mediumMisses, 0);
});

test('same seed gives the same move; different seeds vary the opening', () => {
  const a = chooseMove(START, { level: 'medium', seed: 42 });
  const b = chooseMove(START, { level: 'medium', seed: 42 });
  assert.equal(a?.san, b?.san);
  const openings = new Set<string>();
  for (let seed = 1; seed <= 12; seed += 1) {
    const m = chooseMove(START, { level: 'medium', seed });
    assert.ok(m);
    openings.add(m.san);
  }
  assert.ok(openings.size >= 2, `medium should vary its opening (got ${[...openings].join(', ')})`);
});

test('the PRNG is deterministic and uniform enough', () => {
  const a = mulberry32(123);
  const b = mulberry32(123);
  let sum = 0;
  for (let i = 0; i < 1000; i += 1) {
    const x = a();
    assert.equal(x, b());
    assert.ok(x >= 0 && x < 1);
    sum += x;
  }
  assert.ok(Math.abs(sum / 1000 - 0.5) < 0.05);
});

test('evaluation is symmetric and values material sensibly', () => {
  assert.equal(evaluatePosition(START), 0);
  const mirrored = 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR b KQkq - 0 1';
  assert.equal(evaluatePosition(mirrored), 0);
  // White has an extra queen.
  const upQueen = 'rnb1kbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1';
  assert.ok(evaluatePosition(upQueen) > 800, `white up a queen should score big, got ${evaluatePosition(upQueen)}`);
  // Same position with Black to move flips the sign.
  const upQueenBlackToMove = 'rnb1kbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR b KQkq - 0 1';
  assert.ok(evaluatePosition(upQueenBlackToMove) < -800);
  // Being a queen down for Black is positive for Black when it is Black's move? No: it is negative.
  assert.equal(Math.sign(evaluatePosition(upQueen)) + Math.sign(evaluatePosition(upQueenBlackToMove)), 0);
});

test('self-play games stay legal and terminate', () => {
  for (const [white, black] of [
    ['expert', 'low'],
    ['low', 'low'],
    ['medium', 'medium'],
  ] as [BotLevel, BotLevel][]) {
    const chess = new Chess();
    for (let ply = 0; ply < 60 && !chess.isGameOver(); ply += 1) {
      const level = chess.turn() === 'w' ? white : black;
      const move = chooseMove(chess.fen(), { level, seed: 1000 + ply, timeMs: level === 'expert' ? 120 : undefined });
      assert.ok(move, `no move in a non-terminal position at ply ${ply}`);
      const made = chess.move(move.san); // throws if illegal
      assert.equal(made.from, move.from);
      assert.equal(made.to, move.to);
      assert.equal(made.promotion ?? undefined, move.promotion);
    }
  }
});
