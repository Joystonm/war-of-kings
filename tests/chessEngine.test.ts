import test from 'node:test';
import assert from 'node:assert/strict';
import {
  applyMove,
  createChess,
  findLegalMove,
  getCaptured,
  getHistory,
  getLegalMoves,
  getLegalTargets,
  getPieces,
  getStatus,
  needsPromotion,
  toMoveInfo,
  undoMove,
} from '../src/game/chessEngine.ts';
import { getFen } from '../src/game/chessEngine.ts';

const START_FEN = 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1';

function play(chess: ReturnType<typeof createChess>, moves: string[]) {
  for (const san of moves) {
    const made = chess.move(san);
    assert.ok(made, `expected move ${san} to be legal`);
  }
}

test('starting position has 32 pieces and 20 legal moves', () => {
  const chess = createChess();
  assert.equal(getFen(chess), START_FEN);
  assert.equal(getPieces(chess).length, 32);
  assert.equal(chess.moves().length, 20);
  const status = getStatus(chess);
  assert.equal(status.turn, 'w');
  assert.equal(status.inCheck, false);
  assert.equal(status.isGameOver, false);
});

test('pawn moves one or two squares from its start rank, never three', () => {
  const chess = createChess();
  assert.deepEqual(getLegalTargets(chess, 'e2').sort(), ['e3', 'e4']);
  assert.equal(applyMove(chess, { from: 'e2', to: 'e5' }), null);
  assert.ok(applyMove(chess, { from: 'e2', to: 'e4' }));
  assert.ok(applyMove(chess, { from: 'a7', to: 'a6' }));
  assert.deepEqual(getLegalTargets(chess, 'e4'), ['e5']);
  assert.equal(applyMove(chess, { from: 'e4', to: 'e6' }), null);
});

test('pawns capture diagonally and cannot capture straight ahead', () => {
  const chess = createChess();
  play(chess, ['e4', 'd5']);
  assert.deepEqual(getLegalTargets(chess, 'e4').sort(), ['d5', 'e5']);
  const capture = applyMove(chess, { from: 'e4', to: 'd5' });
  assert.ok(capture);
  const info = toMoveInfo(capture!);
  assert.equal(info.isCapture, true);
  assert.equal(info.captured, 'p');
  assert.equal(info.capturedSquare, 'd5');
  assert.equal(chess.get('d5')?.type, 'p');
});

test('knight moves only in an L shape', () => {
  const chess = createChess();
  assert.deepEqual(getLegalTargets(chess, 'g1').sort(), ['f3', 'h3']);
  assert.equal(applyMove(chess, { from: 'g1', to: 'g3' }), null);
  assert.ok(applyMove(chess, { from: 'g1', to: 'f3' }));
  assert.ok(applyMove(chess, { from: 'a7', to: 'a6' }));
  assert.ok(getLegalTargets(chess, 'f3').includes('g5'));
  assert.ok(applyMove(chess, { from: 'f3', to: 'g5' }));
  assert.ok(applyMove(chess, { from: 'a6', to: 'a5' }));
  assert.equal(applyMove(chess, { from: 'g5', to: 'g6' }), null);
});

test('bishop moves diagonally only, rook orthogonally only, queen both', () => {
  const chess = createChess();
  play(chess, ['e4', 'e5', 'f1c4', 'f8c5', 'd1h5', 'd8h4']);
  // White bishop c4 -> diagonals
  const bishopTargets = getLegalTargets(chess, 'c4');
  assert.ok(bishopTargets.includes('b5'));
  assert.ok(bishopTargets.includes('d5'));
  assert.ok(!bishopTargets.includes('c5'));
  // A rook on an open file slides along ranks and files only, and stops at the first blocker.
  const open = createChess('k3r3/8/8/8/8/8/4R3/7K w - - 0 1');
  const rookTargets = getLegalTargets(open, 'e2');
  assert.ok(rookTargets.includes('e8'), 'rook captures the enemy rook on the e-file');
  assert.ok(rookTargets.includes('a2'));
  assert.ok(rookTargets.includes('h2'));
  assert.ok(rookTargets.includes('e7'));
  assert.ok(!rookTargets.includes('d3'));
  assert.ok(!rookTargets.includes('f3'));
  const queenPos = createChess('k7/8/8/8/3Q4/8/8/4K3 w - - 0 1');
  const queenTargets = getLegalTargets(queenPos, 'd4');
  assert.ok(queenTargets.includes('d8'));
  assert.ok(queenTargets.includes('a4'));
  assert.ok(queenTargets.includes('h8'));
  assert.ok(queenTargets.includes('a1'));
  assert.ok(queenTargets.includes('d7'));
  assert.ok(!queenTargets.includes('e6'));
  assert.ok(!queenTargets.includes('d5') === false, 'd5 is a straight-line queen move');
});

test('king moves exactly one square', () => {
  const chess = createChess('4k3/8/8/8/8/8/4K3/8 w - - 0 1');
  assert.deepEqual(getLegalTargets(chess, 'e2').sort(), ['d1', 'd2', 'd3', 'e1', 'e3', 'f1', 'f2', 'f3']);
});

test('castling kingside and queenside moves both king and rook', () => {
  const kingside = createChess('r3k2r/8/8/8/8/8/8/R3K2R w KQkq - 0 1');
  const whiteKingSide = applyMove(kingside, { from: 'e1', to: 'g1' });
  assert.ok(whiteKingSide);
  const ksInfo = toMoveInfo(whiteKingSide!);
  assert.equal(ksInfo.isCastle, true);
  assert.equal(ksInfo.rookFrom, 'h1');
  assert.equal(ksInfo.rookTo, 'f1');
  assert.equal(kingside.get('g1')?.type, 'k');
  assert.equal(kingside.get('f1')?.type, 'r');
  const blackQueenSide = applyMove(kingside, { from: 'e8', to: 'c8' });
  assert.ok(blackQueenSide);
  const qsInfo = toMoveInfo(blackQueenSide!);
  assert.equal(qsInfo.rookFrom, 'a8');
  assert.equal(qsInfo.rookTo, 'd8');
  assert.equal(kingside.get('c8')?.type, 'k');
  assert.equal(kingside.get('d8')?.type, 'r');

  const queenside = createChess('r3k2r/8/8/8/8/8/8/R3K2R w KQkq - 0 1');
  const whiteQueenSide = applyMove(queenside, { from: 'e1', to: 'c1' });
  assert.ok(whiteQueenSide);
  assert.equal(toMoveInfo(whiteQueenSide!).rookFrom, 'a1');
  assert.equal(toMoveInfo(whiteQueenSide!).rookTo, 'd1');
  assert.equal(queenside.get('c1')?.type, 'k');
  assert.equal(queenside.get('d1')?.type, 'r');
});

test('castling is rejected through, out of, or into check', () => {
  const throughCheck = createChess('4k3/8/8/8/8/8/5r2/R3K2R w KQ - 0 1');
  assert.equal(applyMove(throughCheck, { from: 'e1', to: 'g1' }), null);
  const inCheck = createChess('4k3/8/8/8/8/8/4r3/R3K2R w KQ - 0 1');
  assert.equal(applyMove(inCheck, { from: 'e1', to: 'g1' }), null);
});

test('en passant removes the pawn beside the destination', () => {
  const chess = createChess();
  play(chess, ['e4', 'a6', 'e5', 'd5']);
  assert.ok(getLegalTargets(chess, 'e5').includes('d6'));
  const ep = applyMove(chess, { from: 'e5', to: 'd6' });
  assert.ok(ep);
  const info = toMoveInfo(ep!);
  assert.equal(info.isEnPassant, true);
  assert.equal(info.isCapture, true);
  assert.equal(info.captured, 'p');
  assert.equal(info.capturedSquare, 'd5');
  assert.equal(chess.get('d5'), undefined);
  assert.equal(chess.get('d6')?.color, 'w');
});

test('en passant is only available immediately', () => {
  const chess = createChess();
  play(chess, ['e4', 'a6', 'e5', 'd5', 'h3', 'h6']);
  assert.equal(getLegalTargets(chess, 'e5').includes('d6'), false);
});

test('promotion requires a choice and supports queen, rook, bishop and knight', () => {
  for (const promotion of ['q', 'r', 'b', 'n'] as const) {
    const chess = createChess('8/P7/8/8/8/8/7k/K7 w - - 0 1');
    assert.equal(needsPromotion(chess, 'a7', 'a8'), true);
    assert.equal(findLegalMove(chess, 'a7', 'a8'), null);
    const made = applyMove(chess, { from: 'a7', to: 'a8', promotion });
    assert.ok(made, `promotion to ${promotion} should be legal`);
    const info = toMoveInfo(made!);
    assert.equal(info.isPromotion, true);
    assert.equal(info.promotion, promotion);
    assert.equal(chess.get('a8')?.type, promotion);
    assert.equal(chess.get('a8')?.color, 'w');
  }
});

test('a promoted piece is not counted as a captured piece', () => {
  const chess = createChess('8/P7/8/8/8/8/7k/K7 w - - 0 1');
  applyMove(chess, { from: 'a7', to: 'a8', promotion: 'q' });
  assert.deepEqual(getCaptured(chess), { byWhite: [], byBlack: [] });
});

test('check is detected and checkSquare is the king square', () => {
  const chess = createChess('4k3/8/8/8/8/8/4R3/4K3 b - - 0 1');
  const status = getStatus(chess);
  assert.equal(status.inCheck, true);
  assert.equal(status.checkSquare, 'e8');
  assert.equal(status.isCheckmate, false);
});

test("fool's mate is checkmate for Black", () => {
  const chess = createChess();
  play(chess, ['f3', 'e5', 'g4', 'Qh4#']);
  const status = getStatus(chess);
  assert.equal(status.isCheckmate, true);
  assert.equal(status.isGameOver, true);
  assert.equal(status.reason, 'checkmate');
  assert.equal(status.winner, 'b');
  assert.equal(status.inCheck, true);
  assert.equal(status.checkSquare, 'e1');
});

test('stalemate is detected as a draw, not checkmate', () => {
  const chess = createChess('7k/5Q2/6K1/8/8/8/8/8 b - - 0 1');
  const status = getStatus(chess);
  assert.equal(status.isStalemate, true);
  assert.equal(status.isCheckmate, false);
  assert.equal(status.isDraw, true);
  assert.equal(status.isGameOver, true);
  assert.equal(status.reason, 'stalemate');
  assert.equal(status.winner, null);
});

test('insufficient material, threefold repetition and fifty-move draws are detected', () => {
  const bareKings = getStatus(createChess('8/8/4k3/8/8/4K3/8/8 w - - 0 1'));
  assert.equal(bareKings.isDraw, true);
  assert.equal(bareKings.drawReason, 'insufficient-material');

  const threefold = createChess();
  play(threefold, ['Nf3', 'Nf6', 'Ng1', 'Ng8', 'Nf3', 'Nf6', 'Ng1', 'Ng8']);
  const repStatus = getStatus(threefold);
  assert.equal(repStatus.isDraw, true);
  assert.equal(repStatus.drawReason, 'threefold-repetition');

  const fifty = getStatus(createChess('8/8/4k3/8/8/4K3/8/7R w - - 100 80'));
  assert.equal(fifty.isDraw, true);
  assert.equal(fifty.drawReason, 'fifty-move-rule');
});

test('history, captured summary and undo stay consistent', () => {
  const chess = createChess();
  play(chess, ['e4', 'd5', 'exd5', 'Qxd5']);
  const history = getHistory(chess);
  assert.equal(history.length, 4);
  assert.equal(history[2].san, 'exd5');
  assert.equal(history[3].san, 'Qxd5');
  assert.deepEqual(getCaptured(chess), { byWhite: ['p'], byBlack: ['p'] });
  const undone = undoMove(chess);
  assert.equal(undone?.san, 'Qxd5');
  assert.equal(getHistory(chess).length, 3);
  assert.deepEqual(getCaptured(chess), { byWhite: ['p'], byBlack: [] });
  assert.equal(chess.get('d5')?.type, 'p');
  assert.equal(chess.get('d5')?.color, 'w');
  assert.equal(chess.turn(), 'b');
});

test('getLegalMoves returns verbose moves with SAN', () => {
  const chess = createChess();
  const moves = getLegalMoves(chess, 'g1');
  assert.equal(moves.length, 2);
  assert.ok(moves.every((m) => m.san.startsWith('N')));
});
