import test from 'node:test';
import assert from 'node:assert/strict';
import { applyMove, createChess, toMoveInfo } from '../src/game/chessEngine.ts';
import { buildSequence, type BattleSequence } from '../src/game/sequence.ts';
import type { MoveInfo, PieceType } from '../src/game/types.ts';
import {
  ANIM_CROSSFADE,
  ANIM_RATES,
  CLIP_DURATION,
  CLIP_WINDOWS,
  attackerAnimation,
  defenderAnimation,
  kingAnimation,
  roleOfClip,
  secondaryAnimation,
  type AnimRole,
  type AnimState,
} from '../src/game/duelAnimation.ts';

// ---------------------------------------------------------------------------
// Fixtures
// ---------------------------------------------------------------------------

function moveFrom(fen: string, from: string, to: string, setup?: [string, string][]): MoveInfo {
  const chess = createChess(fen);
  for (const [a, b] of setup ?? []) {
    const made = applyMove(chess, { from: a, to: b });
    assert.ok(made, `setup move ${a}-${b} should be legal`);
  }
  const move = applyMove(chess, { from, to });
  assert.ok(move, `expected ${from}-${to} to be legal in ${fen}`);
  return toMoveInfo(move!);
}

function capture(fen: string, from: string, to: string, setup?: [string, string][]): BattleSequence {
  const move = moveFrom(fen, from, to, setup);
  assert.equal(move.isCapture, true, `${move.san} should be a capture`);
  const seq = buildSequence(move, move.givesCheckmate ? { checkmateKingSquare: 'h8' } : {});
  assert.ok(seq.duel, 'every capture carries a duel plan');
  return seq;
}

/** One capture per attacking class (every humanoid uses the counter exchange). */
const ATTACKER_CAPTURES: Record<Exclude<PieceType, 'n'>, BattleSequence> = {
  p: capture('rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1', 'e4', 'd5', [['e2', 'e4'], ['d7', 'd5']]),
  b: capture('4k3/6p1/8/8/8/8/8/2B1K3 w - - 0 1', 'h6', 'g7', [['c1', 'h6'], ['e8', 'e7']]),
  r: capture('4k3/8/8/8/3p4/8/8/3RK3 w - - 0 1', 'd1', 'd4'),
  q: capture('4k3/8/8/8/8/8/3p4/3QK3 w - - 0 1', 'd1', 'd2'),
  k: capture('4k3/8/8/8/8/8/3p4/4K3 w - - 0 1', 'e1', 'd2'),
};

const KNIGHT_CAPTURE = capture('4k3/8/8/8/3p4/5N2/8/4K3 w - - 0 1', 'f3', 'd4');
/** Qxg7#: a capture mate — the counter exchange is skipped for the royal beat. */
const CAPTURE_MATE = capture('7k/5Qp1/6K1/8/8/8/8/8 w - - 0 1', 'f7', 'g7');

/** A humanoid defender of every capturable class: white pawn exd5 takes the black piece on d5 (kings are never captured). */
type DefenderPiece = 'p' | 'n' | 'b' | 'r' | 'q';
const DEFENDERS: Record<DefenderPiece, BattleSequence> = {
  p: capture('4k3/8/8/3p4/4P3/8/8/4K3 w - - 0 1', 'e4', 'd5'),
  n: capture('4k3/8/8/3n4/4P3/8/8/4K3 w - - 0 1', 'e4', 'd5'),
  b: capture('4k3/8/8/3b4/4P3/8/8/4K3 w - - 0 1', 'e4', 'd5'),
  r: capture('4k3/8/8/3r4/4P3/8/8/4K3 w - - 0 1', 'e4', 'd5'),
  q: capture('4k3/8/8/3q4/4P3/8/8/4K3 w - - 0 1', 'e4', 'd5'),
};

function quiet(fen: string, from: string, to: string, mateKing?: string): BattleSequence {
  const move = moveFrom(fen, from, to);
  assert.equal(move.isCapture, false, `${move.san} should be a quiet move`);
  return buildSequence(move, mateKing ? { checkmateKingSquare: mateKing } : {});
}

const QUIET_PAWN = quiet('rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1', 'e2', 'e4');
const QUIET_KNIGHT = quiet('rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1', 'g1', 'f3');
const QUIET_MATE = quiet('7k/8/6K1/8/8/8/8/3Q4 w - - 0 1', 'd1', 'd8', 'h8');
const CASTLE = quiet('r3k2r/8/8/8/8/8/8/R3K2R w KQkq - 0 1', 'e1', 'g1');

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

const EPS = 1e-6;
const DT = 0.004;

function close(actual: number, expected: number, what: string, tol = 1e-6) {
  assert.ok(Math.abs(actual - expected) <= tol, `${what}: expected ${expected}, got ${actual}`);
}

/** The clip time window [min, max] a role may address inside the exported clips. */
function windowFor(state: AnimState, piece: PieceType): [number, number] {
  const cast = piece === 'b';
  switch (state.role) {
    case 'attack':
      return [0, cast ? CLIP_WINDOWS.cast.follow : CLIP_WINDOWS.slash.follow];
    case 'guard':
      return [0, CLIP_WINDOWS.guard.set];
    case 'hit':
      return [0, CLIP_WINDOWS.hit.flinch];
    case 'fall':
      return [CLIP_WINDOWS.fall.start, CLIP_WINDOWS.fall.down];
    case 'victory':
      return [CLIP_WINDOWS.victory.start, CLIP_WINDOWS.victory.hold];
    case 'run':
      return [0, CLIP_DURATION.run];
    case 'walk':
      return [0, CLIP_DURATION.walk];
    case 'idle':
      return [0, CLIP_DURATION.idle];
  }
}

function assertStateSane(state: AnimState, piece: PieceType, label: string) {
  assert.ok(Number.isFinite(state.time), `${label}: time is finite`);
  assert.ok(Number.isFinite(state.since) && state.since >= 0, `${label}: since=${state.since}`);
  assert.ok(state.time >= -EPS, `${label}: negative time ${state.time}`);
  // Loop clocks are wrapped modulo the clip duration by the animator, so only scrubbed
  // (non-looping) clips must stay inside the measured window.
  if (state.loop) return;
  const [lo, hi] = windowFor(state, piece);
  assert.ok(state.time >= lo - EPS && state.time <= hi + EPS, `${label}: ${state.role} time ${state.time} outside [${lo}, ${hi}]`);
}

interface Sample {
  t: number;
  state: AnimState;
}

function sampleStates(seq: BattleSequence, at: (t: number) => AnimState | null): Sample[] {
  const out: Sample[] = [];
  const steps = Math.ceil(seq.duration / DT);
  for (let i = 0; i <= steps; i++) {
    const t = (i / steps) * seq.duration;
    const state = at(t);
    assert.ok(state, `no animation state at t=${t}`);
    out.push({ t, state: state! });
  }
  return out;
}

/** Inside one clip segment the clip clock never runs backwards and a new role starts its fade at once. */
function checkTimeline(samples: Sample[], piece: PieceType, label: string) {
  let prev: Sample | null = null;
  for (const cur of samples) {
    assertStateSane(cur.state, piece, `${label}@${cur.t.toFixed(3)}`);
    if (prev) {
      if (prev.state.role !== cur.state.role) {
        assert.ok(cur.state.since <= DT * 1.5 + EPS, `${label}: role ${prev.state.role}→${cur.state.role} at ${cur.t.toFixed(3)} has since=${cur.state.since}`);
      } else if (!cur.state.loop) {
        assert.ok(cur.state.time >= prev.state.time - EPS, `${label}: ${cur.state.role} ran backwards at ${cur.t.toFixed(3)} (${prev.state.time}→${cur.state.time})`);
      }
    }
    prev = cur;
  }
}

function distinctRoles(states: AnimState[]): AnimRole[] {
  const out: AnimRole[] = [];
  for (const s of states) if (out[out.length - 1] !== s.role) out.push(s.role);
  return out;
}

// ---------------------------------------------------------------------------
// Clip naming
// ---------------------------------------------------------------------------

test('roleOfClip recognises every clip exported from Tripo3D and ignores unknown ones', () => {
  const table: [string, AnimRole | null][] = [
    ['idle.001', 'idle'],
    ['run.001', 'run'],
    ['slash.001', 'attack'],
    ['chop.001', 'attack'],
    ['cast_a_spell.001', 'attack'],
    ['box_01.001', 'guard'],
    ['hit_to_body_01.001', 'hit'],
    ['fall.001', 'fall'],
    ['defeat_02.001', 'fall'],
    ['victory_celebration.001', 'victory'],
    ['preset:quadruped:walk.001', 'walk'],
    ['walk.001', 'walk'],
    ['dance.001', null],
    ['', null],
  ];
  for (const [name, role] of table) {
    assert.equal(roleOfClip(name), role, `clip ${JSON.stringify(name)}`);
  }
});

// ---------------------------------------------------------------------------
// Attacker
// ---------------------------------------------------------------------------

test('humanoid attackers play run → slash → guard → slash → victory → idle, in step with the duel clock', () => {
  for (const piece of ['p', 'b', 'r', 'q', 'k'] as const) {
    const seq = ATTACKER_CAPTURES[piece];
    const T = seq.duel!.times;
    const hasCounter = seq.duel!.hasCounter;
    assert.equal(hasCounter, true, `${piece} capture fixture uses the counter exchange`);

    const expected = (t: number): AnimRole => {
      if (t <= T.approachEnd) return 'run';
      if (t <= T.reboundEnd) return 'attack';
      if (t <= T.parryEnd) return 'guard';
      if (t <= T.victoryStart) return 'attack';
      if (t <= T.victoryEnd) return 'victory';
      return 'idle';
    };

    const samples = sampleStates(seq, (t) => attackerAnimation(seq, t));
    for (const s of samples) {
      assert.equal(s.state.role, expected(s.t), `${piece} attacker role at t=${s.t.toFixed(3)}`);
    }
    assert.deepEqual(distinctRoles(samples.map((s) => s.state)), ['run', 'attack', 'guard', 'attack', 'victory', 'idle'], `${piece} role order`);
    checkTimeline(samples, piece, `${piece} attacker`);

    // The run cycle and the idle breathing loop; the combat clips are scrubbed, not looped.
    for (const s of samples) {
      if (s.state.role === 'run' || s.state.role === 'idle') assert.equal(s.state.loop, true, `${piece} ${s.state.role} loops`);
      if (s.state.role === 'attack' || s.state.role === 'guard' || s.state.role === 'victory') assert.equal(s.state.loop, false, `${piece} ${s.state.role} is scrubbed`);
    }

    // Every role change lands on the same beat the rigid pose changes on.
    assert.equal(attackerAnimation(seq, T.approachEnd).role, 'run');
    assert.equal(attackerAnimation(seq, T.approachEnd + 0.01).role, 'attack');
    assert.equal(attackerAnimation(seq, T.contact1).role, 'attack');
    assert.equal(attackerAnimation(seq, T.reboundEnd + 0.005).role, 'guard');
    assert.equal(attackerAnimation(seq, T.parryEnd).role, 'guard');
    assert.equal(attackerAnimation(seq, T.parryEnd + 0.005).role, 'attack');
    assert.equal(attackerAnimation(seq, T.victoryStart).role, 'attack');
    assert.equal(attackerAnimation(seq, T.victoryStart + 0.005).role, 'victory');
    assert.equal(attackerAnimation(seq, T.victoryEnd + 0.005).role, 'idle');
  }
});

test('attackers swing on the measured key poses: the clip impact lands exactly on each contact', () => {
  for (const piece of ['p', 'r', 'q', 'k'] as const) {
    const seq = ATTACKER_CAPTURES[piece];
    const T = seq.duel!.times;
    const w = CLIP_WINDOWS.slash;
    close(attackerAnimation(seq, T.approachEnd + 1e-4).time, w.coil, `${piece} wind-up starts at the coil`, 3e-3);
    close(attackerAnimation(seq, T.windup1End).time, w.raised, `${piece} first blow is raised at windup1End`);
    close(attackerAnimation(seq, T.contact1).time, w.impact, `${piece} first impact at contact1`);
    close(attackerAnimation(seq, T.reboundEnd).time, w.follow, `${piece} follow-through at reboundEnd`);
    close(attackerAnimation(seq, T.counterStart + 1e-4).time, CLIP_WINDOWS.guard.ready, `${piece} slips into a guard for the counter`, 1e-3);
    close(attackerAnimation(seq, T.contact2).time, CLIP_WINDOWS.guard.step, `${piece} parries at contact2`);
    close(attackerAnimation(seq, T.parryEnd).time, CLIP_WINDOWS.guard.set, `${piece} guard is set at parryEnd`);
    close(attackerAnimation(seq, T.windup2End).time, w.raised, `${piece} finisher is raised at windup2End`);
    close(attackerAnimation(seq, T.contact3).time, w.impact, `${piece} finisher lands at contact3`);
    close(attackerAnimation(seq, T.victoryStart).time, w.impact, `${piece} hit-stop holds the impact pose`);
    close(attackerAnimation(seq, T.victoryEnd).time, CLIP_WINDOWS.victory.raised, `${piece} arms are overhead at victoryEnd`);
  }
});

test('the battle cleric throws with the cast clip and the thrust lands on both contacts', () => {
  const seq = ATTACKER_CAPTURES.b;
  assert.equal(seq.duel!.ranged, true);
  const T = seq.duel!.times;
  const c = CLIP_WINDOWS.cast;
  close(attackerAnimation(seq, T.approachEnd + 1e-4).time, c.coil, 'gather starts at the coil', 3e-3);
  close(attackerAnimation(seq, T.windup1End).time, c.gather, 'first bolt is cast at windup1End');
  close(attackerAnimation(seq, T.contact1).time, c.release, 'first bolt lands at contact1');
  close(attackerAnimation(seq, T.reboundEnd).time, c.follow, 'follow-through at reboundEnd');
  close(attackerAnimation(seq, T.windup2End).time, c.gather, 'smiting bolt is cast at windup2End');
  close(attackerAnimation(seq, T.contact3).time, c.release, 'smiting bolt lands at contact3');
  close(attackerAnimation(seq, T.victoryStart).time, c.release, 'hit-stop holds the release pose');
  // The melee slash windows are never addressed by the cleric.
  for (const s of sampleStates(seq, (t) => attackerAnimation(seq, t))) {
    if (s.state.role === 'attack' || s.state.role === 'guard') {
      assert.ok(s.state.time <= c.follow + EPS, `cast time ${s.state.time} stays inside the cast window`);
    }
  }
});

test('a capture mate skips the counter exchange: the attacker guards through the rebound and then delivers the finisher', () => {
  const seq = CAPTURE_MATE;
  assert.equal(seq.kind, 'checkmate');
  assert.equal(seq.duel!.hasCounter, false);
  const T = seq.duel!.times;
  const w = CLIP_WINDOWS.slash;
  const expected = (t: number): AnimRole => {
    if (t <= T.approachEnd) return 'run';
    if (t <= T.contact1) return 'attack';
    if (t <= T.reboundEnd) return 'guard';
    if (t <= T.victoryStart) return 'attack';
    if (t <= T.victoryEnd) return 'victory';
    return 'idle';
  };
  const samples = sampleStates(seq, (t) => attackerAnimation(seq, t));
  for (const s of samples) assert.equal(s.state.role, expected(s.t), `mate attacker role at t=${s.t.toFixed(3)}`);
  assert.deepEqual(distinctRoles(samples.map((s) => s.state)), ['run', 'attack', 'guard', 'attack', 'victory', 'idle']);
  checkTimeline(samples, seq.attacker.piece, 'mate attacker');

  close(attackerAnimation(seq, T.contact1).time, w.impact, 'first impact');
  close(attackerAnimation(seq, T.contact1 + 1e-4).time, CLIP_WINDOWS.guard.ready, 'rebound becomes a guard step', 1e-3);
  close(attackerAnimation(seq, T.reboundEnd).time, CLIP_WINDOWS.guard.step, 'guard step completes in the rebound');
  close(attackerAnimation(seq, T.windup2End).time, w.raised, 'finisher raised');
  close(attackerAnimation(seq, T.contact3).time, w.impact, 'finisher lands');
  close(attackerAnimation(seq, T.victoryStart).time, w.impact, 'hit-stop holds the impact');
  close(attackerAnimation(seq, T.victoryEnd).time, CLIP_WINDOWS.victory.raised, 'victory completes on the arms-overhead pose');
});

test('the mounted knight gallops with the walk cycle for the whole fight (no biped clips are invented)', () => {
  for (const seq of [KNIGHT_CAPTURE, QUIET_KNIGHT]) {
    const samples = sampleStates(seq, (t) => attackerAnimation(seq, t));
    for (const s of samples) {
      assert.equal(s.state.role, 'walk', `knight role at t=${s.t.toFixed(3)}`);
      assert.equal(s.state.loop, true, 'walk loops');
      close(s.state.time, s.t * ANIM_RATES.walk, 'walk clock', 1e-6);
    }
    assert.ok(samples[samples.length - 1].state.time <= CLIP_DURATION.walk * 4, 'walk clock stays a small multiple of the clip');
  }
});

// ---------------------------------------------------------------------------
// Defender
// ---------------------------------------------------------------------------

test('the defender guards, is rocked by blows, strikes back, parries, and finally falls and stays down', () => {
  const seq = DEFENDERS.p;
  const T = seq.duel!.times;
  const expected = (t: number): AnimRole => {
    if (t <= T.contact1) return 'guard';
    if (t <= T.reboundEnd) return 'hit';
    if (t <= T.contact2) return 'attack';
    if (t <= T.parryEnd) return 'hit';
    if (t <= T.contact3) return 'guard';
    if (t <= seq.phases.deathStart) return 'hit';
    return 'fall';
  };
  const samples = sampleStates(seq, (t) => defenderAnimation(seq, t));
  for (const s of samples) assert.equal(s.state.role, expected(s.t), `defender role at t=${s.t.toFixed(3)}`);
  assert.deepEqual(distinctRoles(samples.map((s) => s.state)), ['guard', 'hit', 'attack', 'hit', 'guard', 'hit', 'fall']);
  checkTimeline(samples, seq.defender!.piece, 'defender');

  // Guard is a slow loop while the attacker closes in, then a scrubbed pose once the blows start.
  for (const s of samples) {
    if (s.t <= T.approachEnd) assert.equal(s.state.loop, true, 'ready guard loops');
    if (s.t > T.approachEnd && s.t <= T.contact1) assert.equal(s.state.loop, false, 'brace/block is scrubbed');
    if (s.t > T.reboundEnd && s.t <= T.parryEnd) assert.equal(s.state.loop, false, 'counter and parry are scrubbed');
    if (s.t > T.contact3) assert.equal(s.state.loop, false, 'hit and fall are scrubbed');
  }
  close(defenderAnimation(seq, T.approachEnd).time, T.approachEnd * ANIM_RATES.guard, 'ready guard clock');
  close(defenderAnimation(seq, T.contact1 + 1e-4).time, CLIP_WINDOWS.hit.start, 'block impact starts the hit clip', 1e-3);
  close(defenderAnimation(seq, T.contact1 + 1e-4).time, 0, 'hit clip starts at zero', 1e-3);
  close(defenderAnimation(seq, T.reboundEnd).time, CLIP_WINDOWS.hit.flinch, 'block-impact recoil ends on the flinch pose');
  close(defenderAnimation(seq, T.contact2).time, CLIP_WINDOWS.slash.impact, 'the counter lands on the slash impact');
  close(defenderAnimation(seq, T.parryEnd).time, CLIP_WINDOWS.hit.flinch, 'being parried ends on the flinch pose');
  close(defenderAnimation(seq, T.windup2End).time, CLIP_WINDOWS.guard.brace, 'brace pose');
  close(defenderAnimation(seq, T.contact3).time, CLIP_WINDOWS.guard.step, 'flinch behind the guard');
  close(defenderAnimation(seq, T.contact3 + 1e-4).time, 0, 'hit-stop starts the hit clip', 1e-3);
  close(defenderAnimation(seq, seq.phases.deathStart).time, CLIP_WINDOWS.hit.touch, 'hit-stop reaches the touch pose');
  close(defenderAnimation(seq, seq.phases.deathStart + 1e-4).time, CLIP_WINDOWS.fall.start, 'death starts the fall clip', 1e-3);
  close(defenderAnimation(seq, seq.phases.deathEnd).time, CLIP_WINDOWS.fall.down, 'the body is on the ground at deathEnd');
  // Fallen: the body lies still at the ground pose while it fades out.
  const midFade = defenderAnimation(seq, seq.phases.deathEnd + 0.1)!;
  assert.equal(midFade.role, 'fall');
  assert.equal(midFade.loop, false);
  close(midFade.time, CLIP_WINDOWS.fall.down, 'fallen holds the ground pose');
  close(midFade.since, 0.1, 'since counts from the end of the death beat');
});

test('each defender class swings with its own clip: the cleric casts, the others slash', () => {
  for (const piece of ['p', 'b', 'r', 'q'] as const) {
    const seq = DEFENDERS[piece];
    const T = seq.duel!.times;
    const win = piece === 'b' ? CLIP_WINDOWS.cast : CLIP_WINDOWS.slash;
    const st = defenderAnimation(seq, T.contact2)!;
    assert.equal(st.role, 'attack', `${piece} defender counters`);
    close(st.time, win.release ?? win.impact, `${piece} defender counter lands on the impact pose`);
    close(defenderAnimation(seq, T.counterStart + 1e-4)!.time, win.coil, `${piece} defender counter winds up from the coil`, 2e-3);
  }
});

test('a defender facing a capture mate gets no counter beat and lies still after the finisher', () => {
  const T = CAPTURE_MATE.duel!.times;
  const seq = CAPTURE_MATE;
  const expected = (t: number): AnimRole => {
    if (t <= T.contact1) return 'guard';
    if (t <= T.reboundEnd) return 'hit';
    if (t <= T.contact3) return 'guard';
    if (t <= seq.phases.deathStart) return 'hit';
    return 'fall';
  };
  const samples = sampleStates(seq, (t) => defenderAnimation(seq, t));
  for (const s of samples) assert.equal(s.state.role, expected(s.t), `mate defender role at t=${s.t.toFixed(3)}`);
  assert.deepEqual(distinctRoles(samples.map((s) => s.state)), ['guard', 'hit', 'guard', 'hit', 'fall']);
  checkTimeline(samples, seq.defender!.piece, 'mate defender');
});

test('the mounted defender walks through the fight and freezes mid-stride once it is cut down', () => {
  const seq = DEFENDERS.n;
  const T = seq.duel!.times;
  const samples = sampleStates(seq, (t) => defenderAnimation(seq, t));
  for (const s of samples) {
    if (s.t <= T.contact3) {
      assert.equal(s.state.role, 'walk', `knight defender role at t=${s.t.toFixed(3)}`);
      assert.equal(s.state.loop, true);
      close(s.state.time, s.t * ANIM_RATES.walk, 'walk clock');
    } else {
      assert.equal(s.state.role, 'fall', `knight defender death role at t=${s.t.toFixed(3)}`);
      assert.equal(s.state.loop, false);
      close(s.state.time, CLIP_WINDOWS.fall.down, 'knight body holds its last stride', 1e-9);
    }
  }
});

test('defenderAnimation is null for sequences without a defender', () => {
  assert.equal(defenderAnimation(QUIET_PAWN, 0.2), null);
  assert.equal(defenderAnimation(QUIET_KNIGHT, 0.5), null);
});

// ---------------------------------------------------------------------------
// Checkmate king, castling rook, quiet moves
// ---------------------------------------------------------------------------

test('the checkmated king guards, staggers on the hit clip, then falls with the fall clip and stays down', () => {
  for (const seq of [CAPTURE_MATE, QUIET_MATE]) {
    assert.ok(seq.checkmate, 'fixture is a checkmate');
    const ph = seq.phases;
    const royalStart = ph.royalStart!;
    const royalFallAt = ph.royalFallAt!;
    const royalEnd = ph.royalEnd!;

    const samples = sampleStates(seq, (t) => kingAnimation(seq, t));
    for (const s of samples) {
      if (s.t < royalStart) {
        assert.equal(s.state.role, 'guard', `king role at t=${s.t.toFixed(3)}`);
        assert.equal(s.state.loop, true);
        close(s.state.time, s.t * ANIM_RATES.guard, 'king guard clock');
      } else if (s.t < royalFallAt) {
        assert.equal(s.state.role, 'hit', `king royal role at t=${s.t.toFixed(3)}`);
        assert.equal(s.state.loop, false);
      } else if (s.t <= royalEnd) {
        assert.equal(s.state.role, 'fall', `king fall role at t=${s.t.toFixed(3)}`);
        assert.equal(s.state.loop, false);
      } else {
        assert.equal(s.state.role, 'fall', `king fallen role at t=${s.t.toFixed(3)}`);
        assert.equal(s.state.loop, false);
        close(s.state.time, CLIP_WINDOWS.fall.down, 'fallen king holds the ground pose');
        close(s.state.since, s.t - royalEnd, 'fallen king since counts from royalEnd');
      }
    }
    checkTimeline(samples, 'k', 'king');
    close(kingAnimation(seq, royalFallAt - 1e-4)!.time, CLIP_WINDOWS.hit.flinch, 'stagger ends on the flinch pose', 1e-3);
    close(kingAnimation(seq, royalFallAt + 1e-4)!.time, CLIP_WINDOWS.fall.start, 'fall starts on the stagger pose', 1e-3);
    close(kingAnimation(seq, royalEnd)!.time, CLIP_WINDOWS.fall.down, 'royal fall ends on the ground pose');
    assert.deepEqual(distinctRoles(samples.map((s) => s.state)), ['guard', 'hit', 'fall'], 'king role order');
  }
  assert.equal(kingAnimation(QUIET_PAWN, 0.2), null);
  assert.equal(kingAnimation(ATTACKER_CAPTURES.p, 1), null);
});

test('the castling rook runs to its square and then rests', () => {
  assert.ok(CASTLE.secondary, 'fixture castles');
  const end = CASTLE.phases.approachEnd;
  const samples = sampleStates(CASTLE, (t) => secondaryAnimation(CASTLE, t));
  for (const s of samples) {
    if (s.t <= end) {
      assert.equal(s.state.role, 'run');
      assert.equal(s.state.loop, true);
      close(s.state.time, s.t * ANIM_RATES.run, 'rook run clock');
    } else {
      assert.equal(s.state.role, 'idle');
      assert.equal(s.state.loop, true);
      close(s.state.time, s.t - end, 'rook idle clock');
    }
  }
  assert.equal(secondaryAnimation(QUIET_PAWN, 0.2), null);
  assert.equal(secondaryAnimation(ATTACKER_CAPTURES.p, 0.5), null);
});

test('quiet moves sprint and then breathe; a quiet checkmate raises both arms in victory before settling', () => {
  // Pawn: run for the whole glide, then idle.
  for (const s of sampleStates(QUIET_PAWN, (t) => attackerAnimation(QUIET_PAWN, t))) {
    if (s.t < QUIET_PAWN.phases.approachEnd) {
      assert.equal(s.state.role, 'run');
      assert.equal(s.state.loop, true);
      close(s.state.time, s.t * ANIM_RATES.run, 'pawn run clock');
    }
  }
  const afterPawn = attackerAnimation(QUIET_PAWN, QUIET_PAWN.duration + 0.2);
  assert.equal(afterPawn.role, 'idle');
  close(afterPawn.time, 0.2, 'idle clock starts on arrival');
  close(afterPawn.since, 0.2, 'idle fade starts on arrival');

  // Quiet mate: run in, settle, raise the arms for the royal beat, lower them before the sequence ends.
  const end = QUIET_MATE.phases.approachEnd;
  const samples = sampleStates(QUIET_MATE, (t) => attackerAnimation(QUIET_MATE, t));
  checkTimeline(samples, QUIET_MATE.attacker.piece, 'quiet mate attacker');
  const roles = distinctRoles(samples.map((s) => s.state));
  assert.deepEqual(roles, ['run', 'idle', 'victory', 'idle'], 'run → idle → victory → idle');
  const states = samples.map((s) => s.state);
  const firstVictory = states.find((s) => s.role === 'victory')!;
  assert.ok(firstVictory.since <= DT * 1.5, 'victory starts its fade immediately');
  const lastVictory = [...states].reverse().find((s) => s.role === 'victory')!;
  assert.ok(lastVictory.time >= CLIP_WINDOWS.victory.raised, 'arms reach overhead during the victory beat');
  assert.ok(lastVictory.time <= CLIP_WINDOWS.victory.hold + 1e-9, 'the clip never runs past the arms-overhead pumping section');
  assert.equal(attackerAnimation(QUIET_MATE, QUIET_MATE.duration).role, 'idle', 'settles back to idle before the ghost is retired');
  assert.ok(QUIET_MATE.duration - end > 1.6, 'the royal beat lasts long enough for the flourish');
  assert.equal(attackerAnimation(QUIET_MATE, QUIET_MATE.duration).loop, true);
});

// ---------------------------------------------------------------------------
// Global invariants
// ---------------------------------------------------------------------------

test('every animation state addressed over every sequence stays inside its exported clip', () => {
  const all: BattleSequence[] = [
    ...Object.values(ATTACKER_CAPTURES),
    KNIGHT_CAPTURE,
    CAPTURE_MATE,
    ...Object.values(DEFENDERS),
    QUIET_PAWN,
    QUIET_KNIGHT,
    QUIET_MATE,
    CASTLE,
  ];
  for (const seq of all) {
    const attacker = seq.attacker.piece;
    for (let t = -0.05; t <= seq.duration + 0.1; t += DT) {
      const a = attackerAnimation(seq, t);
      assertStateSane(a, attacker, `${seq.kind}:${seq.move.san} attacker@${t.toFixed(3)}`);
      const d = defenderAnimation(seq, t);
      if (d) assertStateSane(d, seq.defender!.piece, `${seq.kind}:${seq.move.san} defender@${t.toFixed(3)}`);
      const k = kingAnimation(seq, t);
      if (k) assertStateSane(k, 'k', `${seq.kind}:${seq.move.san} king@${t.toFixed(3)}`);
      const s = secondaryAnimation(seq, t);
      if (s) assertStateSane(s, 'r', `${seq.kind}:${seq.move.san} secondary@${t.toFixed(3)}`);
    }
  }
});

test('the clip windows describe the real exported clips (sanity of the measured constants)', () => {
  // Ordered window edges and durations measured from the Tripo3D GLBs in public/assets/models/animated/.
  const s = CLIP_WINDOWS.slash;
  assert.ok(s.coil < s.raised && s.raised < s.impact && s.impact < s.follow && s.follow < CLIP_DURATION.slash);
  const c = CLIP_WINDOWS.cast;
  assert.ok(c.coil < c.gather && c.gather < c.release && c.release < c.follow && c.follow < CLIP_DURATION.cast);
  const g = CLIP_WINDOWS.guard;
  assert.ok(g.ready < g.brace && g.brace < g.step && g.step < g.set && g.set < CLIP_DURATION.guard);
  const h = CLIP_WINDOWS.hit;
  assert.ok(h.start < h.touch && h.touch < h.flinch && h.flinch < CLIP_DURATION.hit);
  const f = CLIP_WINDOWS.fall;
  assert.ok(f.start < f.down && f.down < CLIP_DURATION.fall);
  const v = CLIP_WINDOWS.victory;
  assert.ok(v.start < v.raised && v.raised < v.hold && v.hold < CLIP_DURATION.victory);
  assert.equal(CLIP_DURATION.idle, 15.375);
  assert.equal(CLIP_DURATION.run, 1.308);
  assert.equal(CLIP_DURATION.walk, 2.6);
  assert.equal(CLIP_DURATION.fall, 3.042);
  assert.ok(ANIM_RATES.run > 1 && ANIM_RATES.run * 0.64 < CLIP_DURATION.run, 'a sprinting knight-style stride fits inside one run clip');
  assert.ok(ANIM_CROSSFADE > 0 && ANIM_CROSSFADE <= 0.2, 'cross-fade is short');
});
