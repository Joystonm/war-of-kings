import test from 'node:test';
import assert from 'node:assert/strict';
import { applyMove, createChess, toMoveInfo } from '../src/game/chessEngine.ts';
import { buildSequence, evaluateSequence } from '../src/game/sequence.ts';
import type { MoveInfo } from '../src/game/types.ts';

function moveInfoFrom(chess: ReturnType<typeof createChess>, from: string, to: string, promotion?: 'q' | 'r' | 'b' | 'n'): MoveInfo {
  const made = applyMove(chess, { from, to, promotion });
  assert.ok(made, `expected ${from}-${to} to be legal`);
  return toMoveInfo(made!);
}

test('quiet move timings are quick and within target ranges', () => {
  const pawn = moveInfoFrom(createChess(), 'e2', 'e4');
  const pawnSeq = buildSequence(pawn);
  assert.equal(pawnSeq.kind, 'move');
  assert.ok(pawnSeq.duration >= 0.5 && pawnSeq.duration <= 0.9, `pawn duration ${pawnSeq.duration}`);

  const knight = moveInfoFrom(createChess(), 'g1', 'f3');
  const knightSeq = buildSequence(knight);
  assert.ok(knightSeq.duration >= 0.7 && knightSeq.duration <= 1.2, `knight duration ${knightSeq.duration}`);
  assert.equal(knightSeq.path, 'knight');
  assert.equal(knightSeq.camera.mode, 'none');
});

test('quiet knight animation follows the L path and lands on the destination', () => {
  const seq = buildSequence(moveInfoFrom(createChess(), 'g1', 'f3'));
  const mid = evaluateSequence(seq, seq.duration * 0.5);
  // g1 = (2.5, 3.5) -> f3 = (1.5, 1.5). Long leg is along z to (2.5, 1.5), then x to 1.5.
  // At half progress (after easing) the knight is on the first leg; x must stay 2.5.
  assert.ok(Math.abs(mid.attacker.x - 2.5) < 1e-6, `x=${mid.attacker.x}`);
  assert.ok(Math.abs(mid.attacker.z - 2.0) < 1e-6, `z=${mid.attacker.z}`);
  assert.ok(mid.attacker.y > 0.2, 'knight should be airborne mid-leap');
  const end = evaluateSequence(seq, seq.duration);
  assert.ok(Math.abs(end.attacker.x - 1.5) < 1e-6);
  assert.ok(Math.abs(end.attacker.z - 1.5) < 1e-6);
  assert.ok(Math.abs(end.attacker.y) < 1e-6);
  assert.equal(end.finished, true);
});

test('capture sequence: approach, impact, death and settle', () => {
  const chess = createChess();
  applyMove(chess, { from: 'e2', to: 'e4' });
  applyMove(chess, { from: 'd7', to: 'd5' });
  const move = moveInfoFrom(chess, 'e4', 'd5');
  const seq = buildSequence(move);
  assert.equal(seq.kind, 'capture');
  assert.ok(seq.duration >= 1.5 && seq.duration <= 3, `capture duration ${seq.duration}`);
  assert.equal(seq.camera.mode, 'combat');
  assert.ok(seq.defender);
  assert.equal(seq.defender!.piece, 'p');
  assert.equal(seq.defender!.color, 'b');
  assert.equal(seq.defender!.square, 'd5');

  const before = evaluateSequence(seq, seq.phases.impactAt - 0.01);
  assert.equal(before.defender!.visible, true);
  assert.ok(before.defender!.rotX > -0.01);

  const justAfter = evaluateSequence(seq, seq.phases.impactAt + 0.05);
  assert.ok(justAfter.defender!.rotX < -0.1, 'defender reacts to the hit');

  const fallen = evaluateSequence(seq, seq.phases.deathEnd);
  assert.ok(fallen.defender!.rotX < -1.4, 'defender topples to the ground');

  const gone = evaluateSequence(seq, seq.phases.deathEnd + 0.35);
  assert.equal(gone.defender!.visible, false);

  const end = evaluateSequence(seq, seq.duration);
  assert.ok(Math.abs(end.attacker.x - -0.5) < 1e-6, `attacker x=${end.attacker.x}`);
  assert.ok(Math.abs(end.attacker.z - -0.5) < 1e-6, `attacker z=${end.attacker.z}`);
  assert.ok(Math.abs(end.attacker.y) < 1e-6);
  assert.equal(end.finished, true);
  assert.equal(end.cameraPhase, 'done');
});

test('bishop capture fires a probing bolt, repels the counter with a ward, then smites with a bigger bolt', () => {
  const chess = createChess('4k3/6p1/8/8/8/8/8/2B1K3 w - - 0 1');
  applyMove(chess, { from: 'c1', to: 'h6' });
  applyMove(chess, { from: 'e8', to: 'e7' });
  const seq = buildSequence(moveInfoFrom(chess, 'h6', 'g7'));
  assert.equal(seq.kind, 'capture');
  assert.equal(seq.ranged, true);
  assert.equal(seq.attacker.piece, 'b');
  const T = seq.duel!.times;

  const before = evaluateSequence(seq, T.windup1End - 0.02);
  assert.equal(before.projectile!.visible, false);
  const mid1 = evaluateSequence(seq, (T.windup1End + T.contact1) / 2);
  assert.equal(mid1.projectile!.visible, true);
  assert.ok(mid1.projectile!.y > 0.8, 'bolt arcs above the field');
  assert.ok(mid1.projectile!.progress > 0 && mid1.projectile!.progress < 1);

  // While the defender's counter is repelled by the ward no bolt is in flight.
  const between = evaluateSequence(seq, (T.reboundEnd + T.contact2) / 2);
  assert.equal(between.projectile!.visible, false);

  const mid2 = evaluateSequence(seq, (T.windup2End + T.contact3) / 2);
  assert.equal(mid2.projectile!.visible, true);
  assert.ok(mid2.projectile!.scale > mid1.projectile!.scale, 'the smiting bolt is larger than the probing shot');

  const end = evaluateSequence(seq, seq.duration);
  assert.equal(end.projectile!.visible, false);
  assert.ok(Math.abs(end.attacker.x - 2.5) < 1e-6);
  assert.ok(Math.abs(end.attacker.z - -2.5) < 1e-6);
});

test('capture duel is a multi-beat fight with ordered beats and impact cues', () => {
  const chess = createChess();
  applyMove(chess, { from: 'e2', to: 'e4' });
  applyMove(chess, { from: 'd7', to: 'd5' });
  const seq = buildSequence(moveInfoFrom(chess, 'e4', 'd5'));
  const duel = seq.duel;
  assert.ok(duel, 'every capture carries a duel plan');
  assert.equal(duel!.hasCounter, true);
  const T = duel!.times;
  assert.ok(T.approachEnd < T.windup1End, 'approach before first wind-up');
  assert.ok(T.windup1End < T.contact1 && T.contact1 < T.reboundEnd, 'first blow, then rebound');
  assert.ok(T.reboundEnd <= T.counterStart && T.counterStart < T.contact2 && T.contact2 < T.parryEnd, 'counter exchange');
  assert.ok(T.parryEnd < T.windup2End && T.windup2End < T.contact3, 'deep wind-up before the finisher');
  assert.ok(T.contact3 < T.victoryStart && T.victoryStart < T.victoryEnd, 'victory after the killing blow');
  assert.equal(seq.phases.contact1, T.contact1);
  assert.equal(seq.phases.contact2, T.contact2);
  assert.equal(seq.phases.contact3, T.contact3);
  assert.equal(seq.phases.impactAt, T.contact3);

  // Each clash has its own sound/effect cue, and the big beats shake the camera.
  assert.ok(seq.cues.some((c) => c.sound === 'clash' && c.at === T.contact1), 'first blow is blocked with a clash');
  assert.ok(seq.cues.some((c) => c.effect === 'clash' && c.at === T.contact1));
  assert.ok(seq.cues.some((c) => c.sound === 'swing' && c.at < T.contact1 && c.at > T.windup1End - 0.1), 'wind-up whoosh before the first blow');
  assert.ok(seq.cues.some((c) => c.sound === 'clash' && c.at === T.contact2), 'counter is parried with a clash');
  assert.ok(seq.cues.some((c) => c.sound === 'swing' && c.at < T.contact3 && c.at > T.windup2End - 0.1), 'finisher whoosh');
  assert.ok(seq.cues.some((c) => c.sound === 'heavy' && c.at === T.contact3), 'finisher lands with weight');
  assert.ok(seq.cues.some((c) => c.sound === 'death' && c.at >= seq.phases.deathStart), 'death cry after the finisher');
  assert.ok(seq.cues.some((c) => (c.shake ?? 0) > 0 && c.at === T.contact1), 'first clash shakes the camera');
  assert.ok(seq.cues.some((c) => (c.shake ?? 0) > 0 && c.at === T.contact3), 'finisher shakes the camera');
  const firstShake = seq.cues.find((c) => (c.shake ?? 0) > 0 && c.at === T.contact1)!.shake!;
  const lastShake = seq.cues.find((c) => (c.shake ?? 0) > 0 && c.at === T.contact3)!.shake!;
  assert.ok(lastShake > firstShake, 'the finisher hits harder than the opening exchange');
});

test('duel poses: attacker coils, lunges and parries; defender blocks, counters and falls only after the finisher', () => {
  const chess = createChess();
  applyMove(chess, { from: 'e2', to: 'e4' });
  applyMove(chess, { from: 'd7', to: 'd5' });
  const seq = buildSequence(moveInfoFrom(chess, 'e4', 'd5'));
  const duel = seq.duel!;
  const T = duel.times;
  const target = { x: seq.defender!.pos[0], z: seq.defender!.pos[1] };
  const stage = { x: duel.stage[0], z: duel.stage[1] };
  const distToTarget = (p: { x: number; z: number }) => Math.hypot(p.x - target.x, p.z - target.z);
  const defOffSquare = (p: { x: number; z: number }) => Math.hypot(p.x - target.x, p.z - target.z);

  // Wind-up 1: the attacker pulls back away from the defender before striking.
  const atStage = evaluateSequence(seq, T.approachEnd);
  const coiled = evaluateSequence(seq, T.windup1End);
  assert.ok(distToTarget(coiled.attacker) > distToTarget(atStage.attacker) + 0.05, 'attacker coils back');
  assert.ok(coiled.attacker.rotX < 0, 'attacker leans back in the wind-up');

  // First blow: the attacker lunges in and the defender is rocked back, but survives.
  const c1 = evaluateSequence(seq, T.contact1 + 0.02);
  assert.ok(distToTarget(c1.attacker) < distToTarget(atStage.attacker) - 0.1, 'attacker lunges into the first blow');
  assert.equal(c1.defender!.visible, true);
  assert.ok(c1.defender!.rotX < -0.1, 'defender is knocked back by the blocked blow');
  assert.ok(defOffSquare(c1.defender!) > 0.03, 'defender is driven back a step');

  // The defender recovers its guard before the counter.
  const guard = evaluateSequence(seq, T.reboundEnd - 0.005);
  assert.ok(guard.defender!.rotX > -0.1, 'defender re-guards');
  assert.ok(defOffSquare(guard.defender!) < 0.02, 'defender returns to the square');

  // Counter-attack: the defender steps in and swings; the attacker slips off the line.
  const c2 = evaluateSequence(seq, T.contact2);
  assert.ok(defOffSquare(c2.defender!) > 0.15, 'defender steps toward the attacker to counter');
  assert.ok(c2.defender!.rotX > 0.15, 'defender swings in the counter');
  const lineX = duel.dir[0];
  const lineZ = duel.dir[1];
  const lateral = Math.abs((c2.attacker.x - stage.x) * -lineZ + (c2.attacker.z - stage.z) * lineX);
  assert.ok(lateral > 0.1, `attacker sidesteps the counter (lateral ${lateral})`);

  // After the parry both are back on the attack line.
  const reset = evaluateSequence(seq, T.parryEnd + 0.001);
  assert.ok(defOffSquare(reset.defender!) < 0.02, 'defender is thrown back to the square');
  const resetLateral = Math.abs((reset.attacker.x - stage.x) * -lineZ + (reset.attacker.z - stage.z) * lineX);
  assert.ok(resetLateral < 0.02, 'attacker steps back onto the line');

  // Deep wind-up: the attacker coils further than before the first blow.
  const coiled2 = evaluateSequence(seq, T.windup2End);
  assert.ok(distToTarget(coiled2.attacker) > distToTarget(coiled.attacker) + 0.02, 'the finisher wind-up is deeper');

  // Finisher: the defender is still standing right before the blow, then recoils hard in the hit-stop.
  const beforeFinisher = evaluateSequence(seq, T.contact3 - 0.001);
  assert.equal(beforeFinisher.defender!.visible, true);
  assert.ok(beforeFinisher.defender!.rotX > -0.15, 'defender is upright until the killing blow');
  assert.ok(distToTarget(beforeFinisher.attacker) < distToTarget(atStage.attacker) - 0.25, 'attacker leaps in for the finisher');
  const stop = evaluateSequence(seq, T.contact3 + 0.03);
  assert.ok(stop.defender!.rotX < -0.25, 'defender snaps back in the hit-stop');
  assert.ok(defOffSquare(stop.defender!) > defOffSquare(beforeFinisher.defender!) + 0.05, 'defender is driven back by the killing blow');
  const stopLater = evaluateSequence(seq, T.contact3 + 0.06);
  assert.ok(Math.abs(stopLater.attacker.x - stop.attacker.x) < 0.01 && Math.abs(stopLater.attacker.z - stop.attacker.z) < 0.01, 'hit-stop holds the attacker in place');

  // Victory flourish: the winner rises off the ground mid-flourish, then settles exactly on the square.
  const victory = evaluateSequence(seq, (T.victoryStart + T.victoryEnd) / 2);
  assert.ok(victory.attacker.y > 0.03, 'winner rises in a victory flourish');
  assert.ok(Math.abs(victory.attacker.x - target.x) + Math.abs(victory.attacker.z - target.z) < 0.2, 'winner is arriving on the square');
  const end = evaluateSequence(seq, seq.duration);
  assert.ok(Math.abs(end.attacker.x - seq.attacker.toPos[0]) < 1e-6 && Math.abs(end.attacker.z - seq.attacker.toPos[1]) < 1e-6);
  assert.ok(Math.abs(end.attacker.rotX) < 1e-6 && Math.abs(end.attacker.rotZ) < 1e-6 && Math.abs(end.attacker.y) < 1e-6);
  assert.ok(Math.abs(end.attacker.scale - 1) < 1e-6 && Math.abs(end.attacker.squash) < 1e-6);
});

test('royal commander spins through her finisher and lands facing the defender', () => {
  const chess = createChess('4k3/8/8/8/8/8/3p4/3QK3 w - - 0 1');
  const seq = buildSequence(moveInfoFrom(chess, 'd1', 'd2'));
  assert.equal(seq.attacker.piece, 'q');
  const duel = seq.duel!;
  const T = duel.times;
  const facing = Math.atan2(duel.target[0] - duel.stage[0], duel.target[1] - duel.stage[1]);
  const angleFrom = (rotY: number) => Math.abs(Math.atan2(Math.sin(rotY - facing), Math.cos(rotY - facing)));
  const mid = evaluateSequence(seq, (T.windup2End + T.contact3) / 2);
  assert.ok(angleFrom(mid.attacker.rotY) > 2, 'queen is mid-spin during the finisher');
  const land = evaluateSequence(seq, T.contact3);
  assert.ok(angleFrom(land.attacker.rotY) < 1e-6, 'spin completes a full turn back to the defender');
  const mid1 = evaluateSequence(seq, (T.windup1End + T.contact1) / 2);
  assert.ok(angleFrom(mid1.attacker.rotY) > 2, 'queen also spins through the opening strike');
});

test('every capture duel fits 1.5-3 s across all attacker/defender classes, and capture mates fit 3-5 s', () => {
  const setups: Record<string, [string, string, string]> = {
    p: ['4k3/8/8/3x4/4P3/8/8/4K3 w - - 0 1', 'e4', 'd5'],
    n: ['4k3/8/8/8/8/5N2/3x4/6K1 w - - 0 1', 'f3', 'd2'],
    b: ['4k3/8/8/8/8/8/3x4/2B1K3 w - - 0 1', 'c1', 'd2'],
    r: ['4k3/8/8/8/8/8/3x4/3RK3 w - - 0 1', 'd1', 'd2'],
    q: ['4k3/8/8/8/8/8/3x4/3QK3 w - - 0 1', 'd1', 'd2'],
    k: ['4k3/8/8/8/8/8/3x4/3K4 w - - 0 1', 'd1', 'd2'],
  };
  for (const [attacker, [fen, from, to]] of Object.entries(setups)) {
    for (const defender of ['p', 'n', 'b', 'r', 'q']) {
      const chess = createChess(fen.replace('x', defender));
      const seq = buildSequence(moveInfoFrom(chess, from, to));
      assert.equal(seq.kind, 'capture', `${attacker}x${defender}`);
      assert.ok(seq.duration >= 1.5 && seq.duration <= 3, `${attacker}x${defender} duration ${seq.duration}`);
      assert.ok(seq.duel, `${attacker}x${defender} has a duel plan`);
      assert.ok(seq.cues.every((c) => c.at >= 0 && c.at <= seq.duration + 1e-9), `${attacker}x${defender} cues within duration`);
    }
  }
  // Capture checkmates use a shortened duel so the royal beat still fits the 3-5 s window.
  for (const [fen, from, to] of [
    ['3r2k1/5ppp/8/8/8/8/5PPP/3R2K1 w - - 0 1', 'd1', 'd8'],
    ['3r2k1/5ppp/8/8/8/8/5PPP/3Q2K1 w - - 0 1', 'd1', 'd8'],
  ] as const) {
    const chess = createChess(fen);
    const move = moveInfoFrom(chess, from, to);
    assert.equal(move.givesCheckmate, true, `${move.san} should be mate`);
    const seq = buildSequence(move, { check: true, checkmate: true, checkmateKingSquare: 'g8' });
    assert.equal(seq.kind, 'checkmate');
    assert.ok(seq.duel && seq.duel.hasCounter === false, 'capture mates skip the counter exchange');
    assert.ok(seq.duration >= 3 && seq.duration <= 5, `${move.san} duration ${seq.duration}`);
    assert.ok(seq.phases.royalStart !== undefined && seq.phases.royalFallAt! > seq.phases.royalStart, 'royal beat follows the capture');
    assert.ok(seq.duration - seq.phases.royalEnd! >= 0.3, 'the fallen king holds on screen');
  }
});

test('en passant sequence kills the pawn beside the destination', () => {
  const chess = createChess();
  for (const san of ['e4', 'a6', 'e5', 'd5']) chess.move(san);
  const seq = buildSequence(moveInfoFrom(chess, 'e5', 'd6'));
  assert.equal(seq.kind, 'capture');
  assert.ok(seq.defender);
  assert.equal(seq.defender!.square, 'd5');
  // d5 = (-0.5, -0.5), d6 = (-0.5, -1.5)
  assert.ok(Math.abs(seq.defender!.pos[0] - -0.5) < 1e-6);
  assert.ok(Math.abs(seq.defender!.pos[1] - -0.5) < 1e-6);
  const end = evaluateSequence(seq, seq.duration);
  assert.ok(Math.abs(end.attacker.x - -0.5) < 1e-6);
  assert.ok(Math.abs(end.attacker.z - -1.5) < 1e-6);
});

test('castling animates the rook alongside the king', () => {
  const chess = createChess('r3k2r/8/8/8/8/8/8/R3K2R w KQkq - 0 1');
  const seq = buildSequence(moveInfoFrom(chess, 'e1', 'g1'));
  assert.equal(seq.kind, 'move');
  assert.ok(seq.secondary);
  assert.equal(seq.secondary!.from, 'h1');
  assert.equal(seq.secondary!.to, 'f1');
  const mid = evaluateSequence(seq, seq.duration * 0.5);
  assert.ok(mid.secondary);
  assert.ok(Math.abs(mid.secondary!.z - 3.5) < 1e-6);
  const end = evaluateSequence(seq, seq.duration);
  assert.ok(Math.abs(end.secondary!.x - 1.5) < 1e-6);
  assert.ok(Math.abs(end.secondary!.z - 3.5) < 1e-6);
});

test('checkmate sequence includes the royal defeat cinematic and fits 3-5 seconds', () => {
  const chess = createChess();
  for (const san of ['f3', 'e5', 'g4']) chess.move(san);
  const move = moveInfoFrom(chess, 'd8', 'h4');
  const seq = buildSequence(move, { check: true, checkmate: true, checkmateKingSquare: 'e1' });
  assert.equal(seq.kind, 'checkmate');
  assert.ok(seq.duration >= 3 && seq.duration <= 5, `checkmate duration ${seq.duration}`);
  assert.ok(seq.checkmate);
  assert.equal(seq.checkmate!.loser, 'w');
  assert.equal(seq.checkmate!.winner, 'b');
  assert.equal(seq.checkmate!.kingSquare, 'e1');
  assert.ok(seq.phases.royalStart !== undefined && seq.phases.royalFallAt !== undefined && seq.phases.royalEnd !== undefined);
  assert.equal(seq.camera.mode, 'combat');
  assert.ok(seq.camera.royalFocus);

  const beforeRoyal = evaluateSequence(seq, seq.phases.royalStart! - 0.05);
  assert.equal(beforeRoyal.cameraPhase, 'action');
  assert.ok(Math.abs(beforeRoyal.king!.rotX) < 0.1);

  const during = evaluateSequence(seq, (seq.phases.royalFallAt! + seq.phases.royalEnd!) / 2);
  assert.equal(during.cameraPhase, 'royal');
  assert.ok(during.king!.rotX < -0.35, 'the defeated king is falling');

  const after = evaluateSequence(seq, seq.phases.royalEnd! + 0.1);
  assert.ok(after.king!.rotX < -1.4, 'the defeated king lies fallen');

  const cues = seq.cues.map((c) => `${c.sound ?? ''}${c.effect ?? ''}`);
  assert.ok(cues.includes('victory'));
  assert.ok(cues.includes('royal'));
  assert.ok(cues.includes('defeat'));
  const end = evaluateSequence(seq, seq.duration);
  assert.equal(end.finished, true);
});

test('check (not mate) emits check cue and check effect on the king square', () => {
  const chess = createChess('4k3/8/8/8/8/8/4R3/4K3 w - - 0 1');
  const move = moveInfoFrom(chess, 'e2', 'e7');
  const seq = buildSequence(move, { check: true, checkmate: false, checkSquare: 'e8' });
  assert.equal(seq.kind, 'move');
  assert.ok(seq.cues.some((c) => c.sound === 'check'));
  assert.ok(seq.cues.some((c) => c.effect === 'check'));
  assert.ok(seq.cues.every((c) => c.at <= seq.duration));
});

test('every cue lands within the sequence and cues are sorted', () => {
  const chess = createChess();
  applyMove(chess, { from: 'e2', to: 'e4' });
  applyMove(chess, { from: 'd7', to: 'd5' });
  const seq = buildSequence(moveInfoFrom(chess, 'e4', 'd5'));
  let last = -1;
  for (const cue of seq.cues) {
    assert.ok(cue.at >= 0 && cue.at <= seq.duration + 1e-9, `cue at ${cue.at} outside ${seq.duration}`);
    assert.ok(cue.at >= last);
    last = cue.at;
  }
});
