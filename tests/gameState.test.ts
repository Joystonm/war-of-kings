import test from 'node:test';
import assert from 'node:assert/strict';
import { useGameStore, displayTurn, isInputLocked, victoryHeadline, drawReasonLabel } from '../src/game/gameState.ts';
import type { PromotionPiece } from '../src/game/types.ts';

const store = () => useGameStore.getState();

/** Play a move and immediately finish its battle sequence. */
function move(from: string, to: string, promotion?: PromotionPiece) {
  const result = store().attemptMove(from, to, promotion);
  assert.equal(result, 'moved', `expected ${from}-${to} to move, got ${result}`);
  const seq = store().activeSequence;
  assert.ok(seq, 'a move must start a battle sequence');
  store().completeSequence(seq!.id);
}

function freshGame() {
  store().restart();
}

test('store starts in the menu and startGame resets to a playable board', () => {
  store().returnToMenu();
  assert.equal(store().phase, 'menu');
  assert.equal(store().cameraView, 'menu');
  assert.equal(store().chess.history().length, 0);

  store().startGame();
  assert.equal(store().phase, 'playing');
  assert.equal(store().cameraView, 'board');
  assert.equal(store().status.turn, 'w');
  assert.equal(store().history.length, 0);
  assert.equal(store().activeSequence, null);
  assert.equal(store().showVictory, false);
  assert.equal(store().chess.fen(), 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1');
});

test('selecting a piece shows its legal targets; selecting it again deselects', () => {
  freshGame();
  store().selectSquare('e2');
  assert.equal(store().selected, 'e2');
  assert.deepEqual([...store().legalTargets].sort(), ['e3', 'e4']);

  store().selectSquare('e2');
  assert.equal(store().selected, null);
  assert.deepEqual(store().legalTargets, []);

  // An opponent piece cannot be selected on White's turn.
  store().selectSquare('e7');
  assert.equal(store().selected, null);

  // Clicking an empty square clears the selection.
  store().selectSquare('d2');
  store().selectSquare('d5');
  assert.equal(store().selected, null);
  assert.deepEqual(store().legalTargets, []);
});

test('click-to-move: selecting a legal target executes the move', () => {
  freshGame();
  store().selectSquare('e2');
  store().selectSquare('e4');
  assert.equal(store().history.length, 1);
  assert.equal(store().history[0].san, 'e4');
  assert.equal(store().chess.get('e4')?.type, 'p');
  assert.ok(store().activeSequence);
  assert.equal(store().activeSequence!.kind, 'move');
  assert.equal(store().selected, null);
  assert.deepEqual(store().legalTargets, []);
});

test('clicking an enemy piece that is not a legal target does not capture illegally', () => {
  freshGame();
  store().selectSquare('e2');
  store().selectSquare('d7');
  assert.equal(store().history.length, 0);
  assert.equal(store().activeSequence, null);
  assert.equal(store().selected, null);
});

test('attemptMove rejects illegal moves and moves for the wrong side without changing the position', () => {
  freshGame();
  const before = store().chess.fen();
  assert.equal(store().attemptMove('e2', 'e5'), 'illegal');
  assert.equal(store().attemptMove('e7', 'e5'), 'illegal');
  assert.equal(store().attemptMove('e4', 'e5'), 'illegal');
  assert.equal(store().attemptMove('e2', 'e2'), 'illegal');
  assert.equal(store().chess.fen(), before);
  assert.equal(store().activeSequence, null);
  assert.equal(store().history.length, 0);
});

test('engine result updates immediately; input stays locked until the sequence completes', () => {
  freshGame();
  assert.equal(store().attemptMove('e2', 'e4'), 'moved');
  // The chess result is already decided by chess.js.
  assert.equal(store().chess.turn(), 'b');
  assert.equal(store().history.length, 1);
  // ...but the UI still shows White as the active side during the battle sequence.
  assert.equal(displayTurn(store()), 'w');
  assert.equal(isInputLocked(store()), true);

  // Rapid clicks and moves during combat are ignored.
  const seqId = store().activeSequence!.id;
  assert.equal(store().attemptMove('e7', 'e5'), 'locked');
  assert.equal(store().attemptMove('e2', 'e4'), 'locked');
  store().selectSquare('e7');
  assert.equal(store().selected, null);
  assert.equal(store().undo(), false);
  assert.equal(store().history.length, 1);
  assert.equal(store().activeSequence!.id, seqId);

  store().completeSequence(seqId);
  assert.equal(store().activeSequence, null);
  assert.equal(store().cameraView, 'board');
  assert.equal(displayTurn(store()), 'b');
  assert.equal(isInputLocked(store()), false);
});

test('a stale completeSequence id is ignored and cannot unlock the wrong sequence', () => {
  freshGame();
  assert.equal(store().attemptMove('e2', 'e4'), 'moved');
  const firstId = store().activeSequence!.id;
  store().completeSequence('not-a-real-sequence');
  assert.ok(store().activeSequence);
  assert.equal(store().activeSequence!.id, firstId);
  store().completeSequence(firstId);
  assert.equal(store().activeSequence, null);
  // Completing the same id twice is harmless.
  store().completeSequence(firstId);
  assert.equal(store().activeSequence, null);
});

test('turn alternates only after the sequence completes', () => {
  freshGame();
  store().attemptMove('e2', 'e4');
  assert.equal(displayTurn(store()), 'w');
  store().completeSequence(store().activeSequence!.id);
  assert.equal(displayTurn(store()), 'b');
  store().attemptMove('e7', 'e5');
  assert.equal(displayTurn(store()), 'b');
  store().completeSequence(store().activeSequence!.id);
  assert.equal(displayTurn(store()), 'w');
});

test('captures start a combat-camera sequence and undo restores the captured piece afterwards', () => {
  freshGame();
  move('e2', 'e4');
  move('d7', 'd5');
  assert.equal(store().attemptMove('e4', 'd5'), 'moved');
  const seq = store().activeSequence!;
  assert.equal(seq.kind, 'capture');
  assert.equal(seq.defender?.square, 'd5');
  assert.equal(seq.defender?.piece, 'p');
  assert.equal(store().cameraView, 'combat');
  assert.deepEqual(store().cameraFocus, seq.camera.focus);
  // The engine already reflects the capture.
  assert.equal(store().chess.get('d5')?.color, 'w');
  assert.deepEqual(store().captured.byWhite, ['p']);
  assert.equal(store().undo(), false, 'undo is blocked during combat');

  store().completeSequence(seq.id);
  assert.equal(store().cameraView, 'board');
  assert.deepEqual(store().captured.byWhite, ['p']);
  assert.equal(store().history.length, 3);

  // Undo after the capture.
  assert.equal(store().undo(), true);
  assert.equal(store().history.length, 2);
  assert.equal(store().chess.get('d5')?.color, 'b');
  assert.equal(store().chess.get('d5')?.type, 'p');
  assert.equal(store().chess.get('e4')?.color, 'w');
  assert.deepEqual(store().captured.byWhite, []);
  assert.equal(store().status.turn, 'w');
  assert.equal(store().lastMove?.san, 'd5');

  // Undo a normal move too.
  assert.equal(store().undo(), true);
  assert.equal(store().history.length, 1);
  assert.equal(store().undo(), true);
  assert.equal(store().history.length, 0);
  assert.equal(store().lastMove, null);
  assert.equal(store().undo(), false, 'nothing left to undo');
});

test('castling moves both king and rook and undo restores both', () => {
  freshGame();
  for (const [f, t] of [['e2', 'e4'], ['e7', 'e5'], ['g1', 'f3'], ['b8', 'c6'], ['f1', 'c4'], ['f8', 'c5']]) move(f, t);
  assert.equal(store().attemptMove('e1', 'g1'), 'moved');
  const seq = store().activeSequence!;
  assert.equal(seq.kind, 'move');
  assert.equal(seq.secondary?.from, 'h1');
  assert.equal(seq.secondary?.to, 'f1');
  assert.equal(store().chess.get('g1')?.type, 'k');
  assert.equal(store().chess.get('f1')?.type, 'r');
  assert.equal(store().chess.get('h1'), undefined);
  store().completeSequence(seq.id);
  assert.equal(store().undo(), true);
  assert.equal(store().chess.get('e1')?.type, 'k');
  assert.equal(store().chess.get('h1')?.type, 'r');
  assert.equal(store().chess.get('f1'), undefined);
  assert.equal(store().chess.get('g1'), undefined);
});

test('en passant is offered, starts a capture with the pawn beside the destination, and undo restores it', () => {
  freshGame();
  for (const [f, t] of [['e2', 'e4'], ['a7', 'a6'], ['e4', 'e5'], ['d7', 'd5']]) move(f, t);
  store().selectSquare('e5');
  assert.ok(store().legalTargets.includes('d6'));
  assert.equal(store().attemptMove('e5', 'd6'), 'moved');
  const seq = store().activeSequence!;
  assert.equal(seq.kind, 'capture');
  assert.equal(seq.defender?.square, 'd5');
  assert.equal(seq.move.isEnPassant, true);
  assert.equal(store().chess.get('d5'), undefined);
  assert.equal(store().chess.get('d6')?.color, 'w');
  store().completeSequence(seq.id);
  assert.equal(store().undo(), true);
  assert.equal(store().chess.get('d5')?.color, 'b');
  assert.equal(store().chess.get('e5')?.color, 'w');
  assert.equal(store().chess.get('d6'), undefined);
});

test('promotion pauses for a choice, locks input, and supports queen, rook, bishop and knight', () => {
  // White's h-pawn marches, captures on g5 and h7, then promotes by capturing the knight on g8.
  const capturePromo: [string, string][] = [
    ['h2', 'h4'], ['g7', 'g5'], ['h4', 'g5'], ['a7', 'a6'], ['g5', 'g6'], ['a6', 'a5'], ['g6', 'h7'], ['a5', 'a4'],
  ];
  for (const promotion of ['q', 'r', 'b', 'n'] as const) {
    freshGame();
    for (const [f, t] of capturePromo) move(f, t);
    assert.equal(store().status.turn, 'w');
    assert.equal(store().chess.get('h7')?.type, 'p', 'pawn captured the h7 pawn and stands on the seventh rank');

    assert.equal(store().attemptMove('h7', 'g8', promotion), 'moved', `promotion to ${promotion}`);
    const seq = store().activeSequence!;
    assert.equal(seq.move.isPromotion, true);
    assert.equal(seq.move.promotion, promotion);
    assert.equal(store().chess.get('g8')?.type, promotion);
    assert.equal(store().chess.get('g8')?.color, 'w');
    assert.equal(store().notice?.kind, 'promotion');
    store().completeSequence(seq.id);
    assert.equal(store().history[store().history.length - 1].promotion, promotion);
    assert.deepEqual(store().captured.byWhite, ['p', 'p', 'n'], 'captured pieces count; the promotion does not');
  }
});

test('promotion move without a choice opens the chooser and locks input until chosen or cancelled', () => {
  freshGame();
  // White's h-pawn marches, captures on g5 and h7, then promotes by capturing the knight on g8.
  const capturePromo: [string, string][] = [
    ['h2', 'h4'], ['g7', 'g5'], ['h4', 'g5'], ['a7', 'a6'], ['g5', 'g6'], ['a6', 'a5'], ['g6', 'h7'], ['a5', 'a4'],
  ];
  for (const [f, t] of capturePromo) move(f, t);
  const before = store().chess.fen();
  assert.equal(store().attemptMove('h7', 'g8'), 'promotion');
  assert.deepEqual(store().pendingPromotion, { from: 'h7', to: 'g8' });
  assert.equal(store().chess.fen(), before, 'no move is applied until the piece is chosen');
  assert.equal(store().activeSequence, null);
  assert.equal(isInputLocked(store()), true);
  assert.equal(store().attemptMove('e1', 'e2'), 'locked');

  store().cancelPromotion();
  assert.equal(store().pendingPromotion, null);
  assert.equal(isInputLocked(store()), false);
  assert.equal(store().chess.fen(), before);

  assert.equal(store().attemptMove('h7', 'g8'), 'promotion');
  assert.equal(store().choosePromotion('n'), 'moved');
  assert.equal(store().pendingPromotion, null);
  assert.equal(store().chess.get('g8')?.type, 'n');
  assert.equal(store().notice?.kind, 'promotion');
  const seq = store().activeSequence!;
  assert.equal(seq.kind, 'capture', 'the promotion captures the knight on g8');
  assert.equal(seq.move.isPromotion, true);
  store().completeSequence(seq.id);
  assert.equal(store().status.turn, 'b');
});

test("fool's mate triggers the checkmate sequence, locks input, and shows victory only after the cinematic", () => {
  freshGame();
  move('f2', 'f3');
  move('e7', 'e5');
  move('g2', 'g4');
  assert.equal(store().attemptMove('d8', 'h4'), 'moved');
  const seq = store().activeSequence!;
  assert.equal(seq.kind, 'checkmate');
  assert.equal(seq.checkmate?.winner, 'b');
  assert.equal(seq.checkmate?.loser, 'w');
  assert.equal(seq.checkmate?.kingSquare, 'e1');
  assert.ok(seq.duration >= 3 && seq.duration <= 5);
  assert.equal(store().cameraView, 'combat');
  assert.equal(store().status.isCheckmate, true);
  assert.equal(store().status.winner, 'b');
  // Still playing while the royal defeat cinematic runs.
  assert.equal(store().phase, 'playing');
  assert.equal(store().showVictory, false);
  assert.equal(isInputLocked(store()), true);
  assert.equal(store().attemptMove('e1', 'f2'), 'locked');
  assert.equal(store().undo(), false);

  store().completeSequence(seq.id);
  assert.equal(store().phase, 'gameover');
  assert.equal(store().showVictory, true);
  assert.equal(store().cameraView, 'victory');
  assert.equal(store().notice?.kind, 'checkmate');
  assert.equal(store().notice?.text, 'CHECKMATE');
  assert.deepEqual(store().cameraFocus, [0.5, 3.5], 'victory camera focuses the fallen king on e1');
  assert.equal(victoryHeadline(store().status).title, 'BLACK REIGNS');
  assert.equal(displayTurn(store()), 'w', 'the mated side is the engine turn');

  // Undo from the victory screen returns to a live game.
  assert.equal(store().undo(), true);
  assert.equal(store().phase, 'playing');
  assert.equal(store().showVictory, false);
  assert.equal(store().status.isCheckmate, false);
  assert.equal(store().status.turn, 'b', 'undo returns to Black to move, before Qh4#');
});

test('check (not mate) shows a CHECK notice during the sequence', () => {
  freshGame();
  const opening: [string, string][] = [
    ['e2', 'e4'], ['e7', 'e5'], ['g1', 'f3'], ['b8', 'c6'], ['f1', 'b5'], ['a7', 'a6'],
    ['b5', 'c6'], ['d7', 'c6'], ['f3', 'e5'], ['d8', 'd4'], ['e5', 'f3'],
  ];
  for (const [f, t] of opening) move(f, t);
  assert.equal(store().attemptMove('d4', 'e4'), 'moved');
  const seq = store().activeSequence!;
  assert.equal(seq.kind, 'capture');
  assert.equal(store().status.inCheck, true);
  assert.equal(store().status.isCheckmate, false);
  assert.equal(store().status.checkSquare, 'e1');
  assert.equal(store().notice?.kind, 'check');
  assert.equal(store().notice?.text, 'CHECK');
  assert.ok(seq.cues.some((c) => c.sound === 'check'));
  assert.ok(seq.cues.some((c) => c.effect === 'check'));
  store().completeSequence(seq.id);
  assert.equal(store().phase, 'playing');
  assert.equal(store().showVictory, false);
  assert.equal(store().cameraView, 'board');
  // White can answer the check by blocking with Qe2.
  assert.equal(store().attemptMove('d1', 'e2'), 'moved');
  store().completeSequence(store().activeSequence!.id);
  assert.equal(store().status.inCheck, false);
});

test('stalemate ends the game as a draw after the move completes', () => {
  freshGame();
  // Sam Loyd's shortest stalemate (10 moves).
  const line: [string, string][] = [
    ['e2', 'e3'], ['a7', 'a5'], ['d1', 'h5'], ['a8', 'a6'], ['h5', 'a5'], ['h7', 'h5'], ['a5', 'c7'], ['a6', 'h6'],
    ['h2', 'h4'], ['f7', 'f6'], ['c7', 'd7'], ['e8', 'f7'], ['d7', 'b7'], ['d8', 'd3'], ['b7', 'b8'], ['d3', 'h7'],
    ['b8', 'c8'], ['f7', 'g6'], ['c8', 'e6'],
  ];
  for (const [f, t] of line) move(f, t);
  assert.equal(store().status.isStalemate, true, 'position should be stalemate');
  assert.equal(store().status.isCheckmate, false);
  assert.equal(store().status.isDraw, true);
  assert.equal(store().status.winner, null);
  assert.equal(store().phase, 'gameover');
  assert.equal(store().showVictory, true);
  assert.equal(store().cameraView, 'board');
  assert.equal(store().notice?.kind, 'stalemate');
  assert.equal(victoryHeadline(store().status).title, 'STALEMATE');
  assert.equal(drawReasonLabel(store().status), 'Stalemate — no legal moves remain');
});

test('threefold repetition is detected and reported as a draw', () => {
  freshGame();
  for (let i = 0; i < 2; i++) {
    for (const [f, t] of [['g1', 'f3'], ['g8', 'f6'], ['f3', 'g1'], ['f6', 'g8']]) move(f, t);
  }
  assert.equal(store().status.isDraw, true);
  assert.equal(store().status.drawReason, 'threefold-repetition');
  assert.equal(store().phase, 'gameover');
  assert.equal(store().showVictory, true);
  assert.equal(store().notice?.kind, 'draw');
  assert.equal(victoryHeadline(store().status).title, 'DRAW');
});

test('restart clears the board, history, captured pieces and victory state', () => {
  freshGame();
  move('e2', 'e4');
  move('d7', 'd5');
  move('e4', 'd5');
  store().restart();
  assert.equal(store().phase, 'playing');
  assert.equal(store().history.length, 0);
  assert.equal(store().captured.byWhite.length, 0);
  assert.equal(store().activeSequence, null);
  assert.equal(store().showVictory, false);
  assert.equal(store().notice, null);
  assert.equal(store().cameraView, 'board');
  assert.equal(store().status.turn, 'w');
  assert.equal(store().chess.fen(), 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1');
  assert.equal(store().revision > 0, true);
});

test('restart during a battle sequence cancels it cleanly', () => {
  freshGame();
  store().attemptMove('e2', 'e4');
  assert.ok(store().activeSequence);
  store().restart();
  assert.equal(store().activeSequence, null);
  assert.equal(store().history.length, 0);
  assert.equal(store().status.turn, 'w');
  assert.equal(store().attemptMove('d2', 'd4'), 'moved');
});

test('returnToMenu hides the game and blocks play until a new game starts', () => {
  freshGame();
  move('e2', 'e4');
  store().returnToMenu();
  assert.equal(store().phase, 'menu');
  assert.equal(store().cameraView, 'menu');
  assert.equal(isInputLocked(store()), true);
  assert.equal(store().attemptMove('e7', 'e5'), 'locked');
  store().startGame();
  assert.equal(store().phase, 'playing');
  assert.equal(store().history.length, 0);
});

test('notices can be cleared by id', () => {
  freshGame();
  // White's h-pawn marches, captures on g5 and h7, then promotes by capturing the knight on g8.
  const capturePromo: [string, string][] = [
    ['h2', 'h4'], ['g7', 'g5'], ['h4', 'g5'], ['a7', 'a6'], ['g5', 'g6'], ['a6', 'a5'], ['g6', 'h7'], ['a5', 'a4'],
  ];
  for (const [f, t] of capturePromo) move(f, t);
  assert.equal(store().attemptMove('h7', 'g8'), 'promotion');
  assert.equal(store().choosePromotion('q'), 'moved');
  const notice = store().notice!;
  assert.ok(notice);
  assert.equal(notice.kind, 'promotion');
  store().clearNotice(notice.id + 999);
  assert.ok(store().notice, 'wrong id must not clear the notice');
  store().clearNotice(notice.id);
  assert.equal(store().notice, null);
});

test('settings update and camera presets move the view appropriately', () => {
  freshGame();
  const original = store().settings;
  store().setSetting('sfxVolume', 0.25);
  assert.equal(store().settings.sfxVolume, 0.25);
  store().setSetting('showHints', false);
  assert.equal(store().settings.showHints, false);
  store().setSetting('sfxVolume', original.sfxVolume);
  store().setSetting('showHints', original.showHints);

  const nonce = store().cameraNonce;
  store().setCameraPreset('dramatic');
  assert.equal(store().cameraPreset, 'dramatic');
  assert.equal(store().cameraView, 'board');
  assert.ok(store().cameraNonce > nonce);

  store().setCameraView('victory', [1, 2]);
  assert.equal(store().cameraView, 'victory');
  assert.deepEqual(store().cameraFocus, [1, 2]);
  store().setCameraPreset('tactical');
  assert.equal(store().cameraView, 'victory', 'preset changes keep the victory view');
  assert.deepEqual(store().cameraFocus, [1, 2]);

  store().setCameraView('board');
  assert.equal(store().cameraView, 'board');
  assert.deepEqual(store().cameraFocus, [0, 0]);
});
