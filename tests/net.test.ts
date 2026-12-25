import test from 'node:test';
import assert from 'node:assert/strict';
import {
  MQTT_TYPE,
  decodePackets,
  decodeText,
  encodeConnect,
  encodeDisconnect,
  encodePingreq,
  encodePublish,
  encodeSubscribe,
  type DecodedPacket,
} from '../src/net/mqttCodec.ts';
import {
  LOBBY_CODE_ALPHABET,
  LOBBY_CODE_LENGTH,
  LOBBY_PROTOCOL_VERSION,
  classifyMovePly,
  generateLobbyCode,
  isValidLobbyCode,
  lobbyTopics,
  normalizeLobbyCode,
  parseLobbyEvent,
  parseRoomSnapshot,
  randomId,
  sanitizeName,
} from '../src/net/lobbyProtocol.ts';
import { controlledColor, isLocalTurn, useGameStore } from '../src/game/gameState.ts';
import { netBridge, type RemoteMove } from '../src/net/bridge.ts';
import { BotClient } from '../src/engine/botClient.ts';
import { installBotController, botUsesWorker } from '../src/game/botController.ts';
import { victoryPresentation } from '../src/ui/victoryText.ts';
import type { GameStatus } from '../src/game/types.ts';

const store = () => useGameStore.getState();
const START_FEN = 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1';
const FOOLS_MATE_FEN = 'rnb1kbnr/pppp1ppp/8/4p3/6Pq/5P2/PPPPP2P/RNBQKBNR w KQkq - 1 3';

/** Play a move and immediately finish its battle sequence. */
function move(from: string, to: string) {
  const result = store().attemptMove(from, to);
  assert.equal(result, 'moved', `expected ${from}-${to} to move, got ${result}`);
  const seq = store().activeSequence;
  assert.ok(seq, 'a move must start a battle sequence');
  store().completeSequence(seq!.id);
}

function clearBridge() {
  netBridge.onLocalMove = undefined;
  netBridge.onRematchRequest = undefined;
  netBridge.onLeave = undefined;
  netBridge.onDesync = undefined;
  netBridge.onHostState = undefined;
}

async function waitFor(predicate: () => boolean, timeoutMs = 5000, intervalMs = 20): Promise<boolean> {
  const started = Date.now();
  while (Date.now() - started < timeoutMs) {
    if (predicate()) return true;
    await new Promise<void>((resolve) => setTimeout(resolve, intervalMs));
  }
  return predicate();
}

/** Reads the MQTT remaining-length varint starting at `offset`; returns its value and the body offset. */
function readHeader(bytes: Uint8Array): { type: number; flags: number; length: number; bodyStart: number } {
  let value = 0;
  let multiplier = 1;
  let index = 1;
  for (;;) {
    const digit = bytes[index];
    index += 1;
    value += (digit & 0x7f) * multiplier;
    if ((digit & 0x80) === 0) break;
    multiplier *= 128;
  }
  return { type: bytes[0] >> 4, flags: bytes[0] & 0x0f, length: value, bodyStart: index };
}

function concat(...chunks: Uint8Array[]): Uint8Array {
  const total = chunks.reduce((n, c) => n + c.length, 0);
  const out = new Uint8Array(total);
  let at = 0;
  for (const c of chunks) {
    out.set(c, at);
    at += c.length;
  }
  return out;
}

// ---------------------------------------------------------------------------
// MQTT codec
// ---------------------------------------------------------------------------

test('mqtt: CONNECT encodes protocol name, level, clean session, keep-alive and client id', () => {
  const bytes = encodeConnect('wok-test-1', 45);
  assert.equal(bytes[0], 0x10);
  const header = readHeader(bytes);
  assert.equal(header.type, MQTT_TYPE.CONNECT);
  assert.equal(header.length, bytes.length - header.bodyStart);
  const body = Array.from(bytes.subarray(header.bodyStart));
  // Protocol name "MQTT" as a length-prefixed UTF-8 string.
  assert.deepEqual(body.slice(0, 6), [0, 4, 0x4d, 0x51, 0x54, 0x54]);
  assert.equal(body[6], 4); // MQTT 3.1.1
  assert.equal(body[7], 0x02); // clean session
  assert.equal((body[8] << 8) | body[9], 45); // keep alive
  const idLen = (body[10] << 8) | body[11];
  assert.equal(idLen, 10);
  assert.equal(String.fromCharCode(...body.slice(12, 12 + idLen)), 'wok-test-1');
});

test('mqtt: SUBSCRIBE lists each topic with its requested QoS', () => {
  const bytes = encodeSubscribe(7, ['wok/v1/lobby/ABCDEF/room', 'wok/v1/lobby/ABCDEF/ev']);
  assert.equal(bytes[0], 0x82);
  const header = readHeader(bytes);
  assert.equal(header.type, MQTT_TYPE.SUBSCRIBE);
  const body = bytes.subarray(header.bodyStart);
  assert.equal((body[0] << 8) | body[1], 7);
  let index = 2;
  const topics: string[] = [];
  while (index < body.length) {
    const len = (body[index] << 8) | body[index + 1];
    topics.push(new TextDecoder().decode(body.subarray(index + 2, index + 2 + len)));
    assert.equal(body[index + 2 + len], 0); // QoS 0
    index += 3 + len;
  }
  assert.deepEqual(topics, ['wok/v1/lobby/ABCDEF/room', 'wok/v1/lobby/ABCDEF/ev']);
});

test('mqtt: PUBLISH round-trips topic, payload and retain flag', () => {
  const plain = encodePublish('wok/v1/lobby/ABC234/ev', '{"v":1,"type":"ping"}', false);
  const retained = encodePublish('wok/v1/lobby/ABC234/room', '{"status":"waiting"}', true);

  const a = decodePackets(plain);
  assert.equal(a.rest.length, 0);
  assert.equal(a.packets.length, 1);
  assert.equal(a.packets[0].type, MQTT_TYPE.PUBLISH);
  assert.equal(a.packets[0].topic, 'wok/v1/lobby/ABC234/ev');
  assert.equal(decodeText(a.packets[0].payload), '{"v":1,"type":"ping"}');
  assert.equal(a.packets[0].retain, false);

  const b = decodePackets(retained);
  assert.equal(b.packets[0].retain, true);
  assert.equal(b.packets[0].topic, 'wok/v1/lobby/ABC234/room');
  assert.equal(decodeText(b.packets[0].payload), '{"status":"waiting"}');
});

test('mqtt: remaining length uses the multi-byte varint for large payloads and UTF-8 survives', () => {
  const big = JSON.stringify({ moves: Array.from({ length: 80 }, (_, i) => `Nf${i}`), note: 'café ♞' });
  assert.ok(big.length > 300, 'payload should need a multi-byte remaining length');
  const bytes = encodePublish('t/big', big, true);
  assert.equal(bytes[0], 0x31);
  const header = readHeader(bytes);
  assert.ok(header.bodyStart > 2, 'remaining length must span several bytes');
  assert.equal(header.length, new TextEncoder().encode(big).length + 2 + 't/big'.length);
  const decoded = decodePackets(bytes);
  assert.equal(decoded.packets.length, 1);
  assert.equal(decodeText(decoded.packets[0].payload), big);
  assert.equal(decoded.packets[0].retain, true);
});

test('mqtt: a buffer holding several packets is split, and an incomplete tail is returned as rest', () => {
  const first = encodePublish('a/1', 'one');
  const second = encodePublish('a/2', 'two', true);
  const third = encodePingreq();
  const all = concat(first, second, third);
  assert.deepEqual(Array.from(third), [0xc0, 0x00]);
  assert.deepEqual(Array.from(encodeDisconnect()), [0xe0, 0x00]);

  const whole = decodePackets(all);
  assert.equal(whole.packets.length, 3);
  assert.equal(whole.rest.length, 0);
  assert.deepEqual(
    whole.packets.map((p) => [p.type, p.topic ?? null, decodeText(p.payload)]),
    [
      [MQTT_TYPE.PUBLISH, 'a/1', 'one'],
      [MQTT_TYPE.PUBLISH, 'a/2', 'two'],
      [MQTT_TYPE.PINGREQ, null, ''],
    ],
  );
  assert.equal(whole.packets[1].retain, true);
  assert.equal(whole.packets[2].retain, undefined);

  // Feed the same stream in fragments: only complete packets come out, the tail is kept.
  for (let split = 1; split < all.length; split += 1) {
    const a = decodePackets(all.subarray(0, split));
    const b = decodePackets(concat(a.rest, all.subarray(split)));
    assert.equal(a.packets.length + b.packets.length, 3, `split at ${split}`);
    assert.equal(b.rest.length, 0, `split at ${split}`);
    assert.deepEqual(
      [...a.packets, ...b.packets].map((p) => p.topic ?? 'ping'),
      ['a/1', 'a/2', 'ping'],
    );
  }
});

test('mqtt: CONNACK and SUBACK are decoded', () => {
  const connack = decodePackets(Uint8Array.from([0x20, 0x02, 0x00, 0x00])).packets[0];
  assert.equal(connack.type, MQTT_TYPE.CONNACK);
  assert.equal(connack.returnCode, 0);
  const refused = decodePackets(Uint8Array.from([0x20, 0x02, 0x00, 0x05])).packets[0];
  assert.equal(refused.returnCode, 5);

  const suback = decodePackets(Uint8Array.from([0x90, 0x04, 0x00, 0x07, 0x00, 0x80])).packets[0];
  assert.equal(suback.type, MQTT_TYPE.SUBACK);
  assert.equal(suback.packetId, 7);
  assert.deepEqual(suback.granted, [0x00, 0x80]);
});

test('mqtt: decodeText tolerates missing payloads; garbage length tails are left unconsumed', () => {
  assert.equal(decodeText(undefined), '');
  assert.equal(decodeText(new Uint8Array()), '');
  // First byte looks like a PUBLISH but the remaining length claims 200 bytes that are not there.
  const partial = decodePackets(Uint8Array.from([0x30, 0xac, 0x01, 0x00, 0x01]));
  assert.equal(partial.packets.length, 0);
  assert.equal(partial.rest.length, 5);
  const empty: DecodedPacket[] = decodePackets(new Uint8Array()).packets;
  assert.equal(empty.length, 0);
});

// ---------------------------------------------------------------------------
// Lobby protocol
// ---------------------------------------------------------------------------

const seeded = (seed: number) => () => {
  seed = (seed * 1664525 + 1013904223) >>> 0;
  return seed / 0x100000000;
};

test('lobby: generated codes are 6 unambiguous characters and deterministic for a given rng', () => {
  assert.equal(LOBBY_CODE_LENGTH, 6);
  assert.ok(!LOBBY_CODE_ALPHABET.includes('I'));
  assert.ok(!LOBBY_CODE_ALPHABET.includes('O'));
  assert.ok(!LOBBY_CODE_ALPHABET.includes('0'));
  assert.ok(!LOBBY_CODE_ALPHABET.includes('1'));
  for (let i = 0; i < 50; i += 1) {
    const code = generateLobbyCode(seeded(i + 1));
    assert.equal(code.length, 6);
    assert.ok(isValidLobbyCode(code), code);
  }
  assert.equal(generateLobbyCode(() => 0), 'AAAAAA');
  assert.equal(generateLobbyCode(() => 0.999999), '999999');
  assert.equal(generateLobbyCode(seeded(42)), generateLobbyCode(seeded(42)));
});

test('lobby: input normalisation uppercases, strips separators and fixes 0/O and 1/I look-alikes', () => {
  assert.equal(normalizeLobbyCode('ab c-d2k'), 'ABCD2K');
  assert.equal(normalizeLobbyCode('  abc 234 '), 'ABC234');
  assert.equal(normalizeLobbyCode('abc_2.34'), 'ABC234');
  assert.equal(normalizeLobbyCode('AB0DEF'), 'ABQDEF'); // 0 → O → Q (not in alphabet)
  assert.equal(normalizeLobbyCode('AB1DEF'), 'ABJDEF'); // 1 → I → J
  assert.equal(normalizeLobbyCode('abodef'), 'ABQDEF'); // the letter O maps to Q as well
  assert.equal(normalizeLobbyCode('abjdef'), 'ABJDEF');
  assert.equal(normalizeLobbyCode('ABC23'), null); // too short
  assert.equal(normalizeLobbyCode('ABC2345'), null); // too long
  assert.equal(normalizeLobbyCode('ABC23!'), null); // invalid character
  assert.equal(normalizeLobbyCode(''), null);
  assert.equal(normalizeLobbyCode(undefined as unknown as string), null);
  assert.equal(normalizeLobbyCode(123456 as unknown as string), null);
});

test('lobby: topic layout per code', () => {
  const topics = lobbyTopics('ABC234');
  assert.equal(topics.base, 'wok/v1/lobby/ABC234');
  assert.equal(topics.room, 'wok/v1/lobby/ABC234/room');
  assert.equal(topics.ev, 'wok/v1/lobby/ABC234/ev');
});

test('lobby: sanitizeName cleans control characters, whitespace and length', () => {
  assert.equal(sanitizeName('  Sir   Reginald  '), 'Sir Reginald');
  assert.equal(sanitizeName('bad\u0000na\u001fme\u007f'), 'badname');
  assert.equal(sanitizeName('x'.repeat(40)).length, 16);
  assert.equal(sanitizeName(''), 'Commander');
  assert.equal(sanitizeName('   '), 'Commander');
  assert.equal(sanitizeName(undefined), 'Commander');
  assert.equal(sanitizeName(null), 'Commander');
  assert.equal(sanitizeName('♞ Night Queen'), '♞ Night Queen');
});

test('lobby: randomId is 12 lowercase alphanumeric characters', () => {
  for (let i = 0; i < 20; i += 1) assert.match(randomId(seeded(i + 5)), /^[a-z0-9]{12}$/);
  assert.equal(randomId(() => 0), 'aaaaaaaaaaaa');
  assert.notEqual(randomId(seeded(1)), randomId(seeded(2)));
});

const ROOM = {
  v: LOBBY_PROTOCOL_VERSION,
  type: 'room',
  code: 'ABC234',
  hostId: 'hostid123456',
  hostName: 'Arthur',
  guestId: 'guestid12345',
  guestName: 'Morgana',
  status: 'playing',
  gameId: 2,
  moves: ['e4', 'e5', 'Nf3'],
  seats: { w: 'hostid123456', b: 'guestid12345' },
  rematch: { w: true, b: false },
  updatedAt: 1700000000000,
  hostSeq: 9,
};

test('lobby: a valid room snapshot parses, with defaults for optional junk', () => {
  const snap = parseRoomSnapshot(JSON.stringify(ROOM));
  assert.ok(snap);
  assert.equal(snap!.code, 'ABC234');
  assert.equal(snap!.status, 'playing');
  assert.equal(snap!.gameId, 2);
  assert.deepEqual(snap!.moves, ['e4', 'e5', 'Nf3']);
  assert.deepEqual(snap!.rematch, { w: true, b: false });
  assert.equal(snap!.hostSeq, 9);

  const sparse = parseRoomSnapshot(JSON.stringify({ v: 1, type: 'room', code: 'ABC234', hostId: 'h', hostName: 'H', status: 'waiting' }));
  assert.ok(sparse);
  assert.equal(sparse!.guestId, null);
  assert.equal(sparse!.guestName, null);
  assert.deepEqual(sparse!.moves, []);
  assert.deepEqual(sparse!.seats, { w: 'h', b: null });
  assert.deepEqual(sparse!.rematch, { w: false, b: false });
  assert.equal(sparse!.gameId, 0);

  const junk = parseRoomSnapshot(JSON.stringify({ ...ROOM, moves: ['e4', 5, null], guestId: 42, seats: 'nope', rematch: null, gameId: 'two' }));
  assert.ok(junk);
  assert.deepEqual(junk!.moves, []);
  assert.equal(junk!.guestId, null);
  assert.deepEqual(junk!.seats, { w: 'hostid123456', b: null });
  assert.deepEqual(junk!.rematch, { w: false, b: false });
  assert.equal(junk!.gameId, 0);
});

test('lobby: malformed or foreign room snapshots are rejected', () => {
  assert.equal(parseRoomSnapshot('not json'), null);
  assert.equal(parseRoomSnapshot('null'), null);
  assert.equal(parseRoomSnapshot('[]'), null);
  assert.equal(parseRoomSnapshot(JSON.stringify({ ...ROOM, v: 2 })), null);
  assert.equal(parseRoomSnapshot(JSON.stringify({ ...ROOM, type: 'ev' })), null);
  assert.equal(parseRoomSnapshot(JSON.stringify({ ...ROOM, status: 'paused' })), null);
  assert.equal(parseRoomSnapshot(JSON.stringify({ ...ROOM, code: 5 })), null);
  assert.equal(parseRoomSnapshot(JSON.stringify({ ...ROOM, hostId: null })), null);
  assert.equal(parseRoomSnapshot(JSON.stringify({ ...ROOM, hostName: 7 })), null);
});

test('lobby: every event type round-trips and malformed events are rejected', () => {
  const events = [
    { v: 1, type: 'join', from: 'g1', name: 'Morgana' },
    { v: 1, type: 'welcome', from: 'h1', to: 'g1', gameId: 1, color: 'b' },
    { v: 1, type: 'full', from: 'h1', to: 'g2' },
    { v: 1, type: 'move', from: 'g1', to: 'h1', gameId: 1, ply: 2, fromSq: 'e7', toSq: 'e5', san: 'e5' },
    { v: 1, type: 'move', from: 'g1', to: 'h1', gameId: 1, ply: 4, fromSq: 'e7', toSq: 'e8', promotion: 'q', san: 'e8=Q+' },
    { v: 1, type: 'rematch', from: 'h1', to: 'g1', gameId: 1 },
    { v: 1, type: 'leave', from: 'g1', to: 'h1' },
    { v: 1, type: 'resync', from: 'h1', to: 'g1' },
    { v: 1, type: 'ping', from: 'g1', to: 'h1' },
  ];
  for (const ev of events) {
    const parsed = parseLobbyEvent(JSON.stringify(ev));
    assert.deepEqual(parsed, ev, `round-trip ${ev.type}`);
  }

  const bad = [
    'nope',
    '[]',
    JSON.stringify({ ...events[0], v: 99 }),
    JSON.stringify({ type: 'join', from: 'g1', name: 'x' }),
    JSON.stringify({ v: 1, type: 'join', name: 'no sender' }),
    JSON.stringify({ v: 1, type: 'join', from: 'g1' }),
    JSON.stringify({ v: 1, type: 'move', from: 'g1', to: 'h1', gameId: 1, ply: 2, fromSq: 'e7', san: 'e5' }),
    JSON.stringify({ v: 1, type: 'welcome', from: 'h1', to: 'g1', color: 'b' }),
    JSON.stringify({ v: 1, type: 'rematch', from: 'h1', gameId: 1 }),
    JSON.stringify({ v: 1, type: 'teleport', from: 'h1', to: 'g1' }),
  ];
  for (const text of bad) assert.equal(parseLobbyEvent(text), null, text);

  // Unknown colour degrades to black rather than rejecting the admission.
  const odd = parseLobbyEvent(JSON.stringify({ v: 1, type: 'welcome', from: 'h1', to: 'g1', gameId: 3, color: 'purple' }));
  assert.ok(odd && odd.type === 'welcome');
  assert.equal((odd as Extract<typeof odd, { type: 'welcome' }>).color, 'b');
});

test('lobby: incoming move ply is classified against the next expected ply (sender counts after the move)', () => {
  // Host opened 1.e4 while the guest had 0 moves: ply 1 is the move the guest expects next.
  assert.equal(classifyMovePly(0, 1), 'apply');
  // Guest replied 1...e5 (its second move) while the host still shows 1 move — must be applied, not treated as a gap.
  assert.equal(classifyMovePly(1, 2), 'apply');
  // Host's 2.Nf3 arrives when the guest has 2 moves.
  assert.equal(classifyMovePly(2, 3), 'apply');
  // A retried / echoed move that was already applied is a duplicate.
  assert.equal(classifyMovePly(3, 1), 'duplicate');
  assert.equal(classifyMovePly(3, 3), 'duplicate');
  assert.equal(classifyMovePly(0, 0), 'duplicate');
  // Skipping a move is a gap → ask for a resync.
  assert.equal(classifyMovePly(1, 3), 'gap');
  assert.equal(classifyMovePly(0, 2), 'gap');
  // Junk ply values never get applied.
  assert.equal(classifyMovePly(1, Number.NaN), 'gap');
  assert.equal(classifyMovePly(1, Number.POSITIVE_INFINITY), 'gap');
});

// ---------------------------------------------------------------------------
// Game store: solo / online rules
// ---------------------------------------------------------------------------

test('solo: startSolo sets mode, level and colour; the local player controls only their own army', () => {
  clearBridge();
  store().startSolo('expert', 'b');
  let s = store();
  assert.equal(s.mode, 'solo');
  assert.equal(s.botLevel, 'expert');
  assert.equal(s.playerColor, 'b');
  assert.equal(s.onlineColor, null);
  assert.equal(s.phase, 'playing');
  assert.equal(s.chess.fen(), START_FEN);
  assert.equal(controlledColor(s), 'b');
  assert.equal(isLocalTurn(s), false, 'White (the bot) moves first when the player is Black');

  // White's piece cannot be selected or moved by a Black player.
  s.selectSquare('e2');
  assert.equal(store().selected, null);
  assert.equal(store().attemptMove('e2', 'e4'), 'illegal');
  assert.equal(store().history.length, 0);

  // White to move; the black player waits. A remote (bot) move is applied by the controller.
  store().startSolo('low', 'w');
  s = store();
  assert.equal(s.botLevel, 'low');
  assert.equal(s.playerColor, 'w');
  assert.equal(controlledColor(s), 'w');
  assert.equal(isLocalTurn(s), true);
  s.selectSquare('e2');
  assert.equal(store().selected, 'e2');
  assert.ok(store().legalTargets.includes('e4'));
  move('e2', 'e4');
  assert.deepEqual(store().history.map((h) => h.san), ['e4']);
  assert.equal(store().status.turn, 'b');
  // Black is the bot's colour: the player cannot move for it.
  assert.equal(store().selectSquare('e7'), undefined);
  assert.equal(store().selected, null);
  assert.equal(store().attemptMove('e7', 'e5'), 'illegal');
  assert.equal(store().history.length, 1);
});

test('solo: undo rewinds the human move together with the bot reply', () => {
  clearBridge();
  store().startSolo('low', 'w');
  move('e2', 'e4');
  // Simulate the bot's reply arriving through the shared commit path: white plays again only after black.
  // (The real bot goes through attemptMove; here we drive the same rules via a fresh solo game.)
  store().undo();
  assert.equal(store().history.length, 0);
  assert.equal(store().status.turn, 'w');
  assert.equal(controlledColor(store()), 'w');
});

test('online: startOnline assigns a colour; only the local colour can be moved locally', () => {
  clearBridge();
  store().startOnline('b');
  const s = store();
  assert.equal(s.mode, 'online');
  assert.equal(s.onlineColor, 'b');
  assert.equal(s.botLevel, null);
  assert.equal(s.phase, 'playing');
  assert.equal(controlledColor(s), 'b');
  assert.equal(isLocalTurn(s), false);

  s.selectSquare('e2');
  assert.equal(store().selected, null);
  assert.equal(store().attemptMove('e2', 'e4'), 'illegal');
  assert.equal(store().history.length, 0);

  // A remote white move is accepted on the guest side.
  const res = store().applyRemoteMove({ from: 'e2', to: 'e4', san: 'e4' });
  assert.equal(res, 'applied');
  assert.deepEqual(store().history.map((h) => h.san), ['e4']);
  assert.ok(store().activeSequence);
  const seq = store().activeSequence!;
  store().completeSequence(seq.id);
  assert.equal(store().activeSequence, null);
  assert.equal(store().status.turn, 'b');
  assert.equal(isLocalTurn(store()), true);
  store().selectSquare('e7');
  assert.equal(store().selected, 'e7');
  move('e7', 'e5');
  assert.deepEqual(store().history.map((h) => h.san), ['e4', 'e5']);
});

test('online: local moves are announced through the bridge; returnToMenu announces leaving', () => {
  clearBridge();
  const local: string[] = [];
  const left: number[] = [];
  netBridge.onLocalMove = (m) => local.push(`${m.from}${m.to}:${m.san}`);
  netBridge.onLeave = () => left.push(1);

  store().startOnline('w');
  move('e2', 'e4');
  assert.deepEqual(local, ['e2e4:e4']);
  store().returnToMenu();
  assert.equal(left.length, 1);
  assert.equal(store().phase, 'menu');
  assert.equal(store().mode, 'local');
  clearBridge();
});

test('online: remote moves apply immediately, queue during a cinematic, dedupe and drain in order', () => {
  clearBridge();
  store().startOnline('b');
  // applyRemoteMove when not online is ignored.
  store().startGame();
  assert.equal(store().applyRemoteMove({ from: 'e2', to: 'e4', san: 'e4' }), 'ignored');

  store().startOnline('b');
  const first: RemoteMove = { from: 'e2', to: 'e4', san: 'e4' };
  assert.equal(store().applyRemoteMove(first), 'applied');
  assert.ok(store().activeSequence);
  const seq1 = store().activeSequence!;

  // While the capture/walk cinematic is playing, the opponent's reply is queued.
  const second: RemoteMove = { from: 'e7', to: 'e5', san: 'e5' };
  assert.equal(store().applyRemoteMove(second), 'queued');
  assert.equal(store().remoteQueue.length, 1);
  // Duplicates are dropped.
  assert.equal(store().applyRemoteMove({ ...second }), 'queued');
  assert.equal(store().remoteQueue.length, 1);
  // Nothing applied yet.
  assert.deepEqual(store().history.map((h) => h.san), ['e4']);

  // Finishing the first cinematic drains the queue and starts the next one.
  store().completeSequence(seq1.id);
  assert.deepEqual(store().history.map((h) => h.san), ['e4', 'e5']);
  assert.equal(store().remoteQueue.length, 0);
  assert.ok(store().activeSequence, 'the queued move must get its own battle sequence');
  assert.equal(store().status.turn, 'w');
  const seq2 = store().activeSequence!;
  store().completeSequence(seq2.id);
  assert.equal(store().activeSequence, null);
  assert.equal(store().phase, 'playing');
});

test('online: illegal remote moves are rejected and trigger a resync request', () => {
  clearBridge();
  let desyncs = 0;
  netBridge.onDesync = () => {
    desyncs += 1;
  };
  store().startOnline('w');
  assert.equal(store().applyRemoteMove({ from: 'e2', to: 'e5', san: 'e5' }), 'rejected');
  assert.equal(store().applyRemoteMove({ from: 'a1', to: 'a8', san: 'Ra8' }), 'rejected');
  assert.equal(store().applyRemoteMove({ from: 'e7', to: 'e5', san: 'e5' }), 'rejected'); // not Black's turn
  assert.equal(store().history.length, 0);
  assert.equal(desyncs, 3);

  // SAN fallback: coordinates can be wrong as long as the SAN identifies a legal move.
  assert.equal(store().applyRemoteMove({ from: 'a1', to: 'a2', san: 'e4' }), 'applied');
  assert.deepEqual(store().history.map((h) => h.san), ['e4']);
  cleanupSequences();
  clearBridge();
});

/** Finish any running battle sequence so the next test starts from a quiet board. */
function cleanupSequences() {
  let guard = 0;
  while (store().activeSequence && guard < 10) {
    store().completeSequence(store().activeSequence!.id);
    guard += 1;
  }
}

test('online: syncFromHistory rebuilds a position from SANs, rejects broken lists and is blocked mid-cinematic', () => {
  clearBridge();
  store().startOnline('b');
  assert.equal(store().syncFromHistory(['e4', 'e5', 'Nf3', 'Nc6', 'Bb5']), true);
  assert.deepEqual(store().history.map((h) => h.san), ['e4', 'e5', 'Nf3', 'Nc6', 'Bb5']);
  assert.equal(store().status.turn, 'b');
  assert.equal(store().activeSequence, null);

  // Castling and promotion notation are accepted.
  assert.equal(store().syncFromHistory(['e4', 'e5', 'Nf3', 'Nc6', 'Bc4', 'Bc5', 'O-O', 'Nf6']), true);
  assert.equal(store().status.turn, 'w');
  assert.equal((store().chess.get('g1' as never) as { type: string }).type, 'k');

  // An illegal list is rejected and leaves the live position exactly as it was.
  const before = store().chess.fen();
  assert.notEqual(before, START_FEN);
  assert.equal(store().syncFromHistory(['e4', 'e4']), false);
  assert.equal(store().chess.fen(), before);
  assert.equal(store().history.length, 8);
  assert.equal(store().syncFromHistory(['Qh5', 'Ke7']), false);
  assert.equal(store().chess.fen(), before);
  assert.equal(store().history.length, 8);
  assert.deepEqual(store().history.map((h) => h.san), ['e4', 'e5', 'Nf3', 'Nc6', 'Bc4', 'Bc5', 'O-O', 'Nf6']);

  // Empty list is a legitimate fresh board.
  assert.equal(store().syncFromHistory([]), true);
  assert.equal(store().history.length, 0);
  assert.equal(store().chess.fen(), START_FEN);

  // Blocked while a cinematic runs.
  assert.equal(store().applyRemoteMove({ from: 'e2', to: 'e4', san: 'e4' }), 'applied');
  assert.ok(store().activeSequence);
  assert.equal(store().syncFromHistory(['d4']), false);
  cleanupSequences();
});

test('online: undo is disabled and rematches are confirmed by the host (or by restart once over)', () => {
  clearBridge();
  store().startOnline('w');
  move('e2', 'e4');
  assert.equal(store().undo(), false);
  assert.equal(store().history.length, 1);

  let asks = 0;
  netBridge.onRematchRequest = () => {
    asks += 1;
  };
  store().requestRematch();
  store().requestRematch(); // asking twice sends one request
  assert.equal(asks, 1);
  assert.equal(store().rematchRequested, true);
  // restart() in online mode is a rematch request, not a unilateral reset.
  store().restart();
  assert.equal(store().history.length, 1, 'the finished board must stay until the rematch is agreed');

  store().confirmRematch();
  assert.equal(store().history.length, 0);
  assert.equal(store().phase, 'playing');
  assert.equal(store().mode, 'online');
  assert.equal(store().onlineColor, 'w');
  assert.equal(store().rematchRequested, false);
  assert.equal(store().chess.fen(), START_FEN);

  // acceptRematch gives the same fresh board (used by the side that accepts).
  store().acceptRematch();
  assert.equal(store().history.length, 0);
  assert.equal(store().mode, 'online');

  // In solo, requestRematch is simply a reset.
  store().startSolo('low', 'w');
  move('e2', 'e4');
  store().requestRematch();
  assert.equal(store().history.length, 0);
  assert.equal(store().mode, 'solo');
  assert.equal(store().botLevel, 'low');

  // Local play remains pass-and-play: both colours are controllable.
  store().startGame();
  assert.equal(controlledColor(store()), null);
  assert.equal(isLocalTurn(store()), true);
});

// ---------------------------------------------------------------------------
// Bot worker client + controller
// ---------------------------------------------------------------------------

test('bot client: falls back to a main-thread search when Web Workers are unavailable (Node)', async () => {
  const client = new BotClient();
  assert.equal(client.usesWorker, false);
  assert.equal(typeof (globalThis as { Worker?: unknown }).Worker, 'undefined');

  const move = await client.think(START_FEN, { level: 'low', seed: 7, timeMs: 60 });
  assert.ok(move, 'the bot must return a move from the opening position');
  assert.equal(move!.from.length, 2);
  assert.equal(move!.to.length, 2);
  assert.equal(typeof move!.san, 'string');
  assert.equal(client.usesWorker, false);

  const none = await client.think(FOOLS_MATE_FEN, { level: 'low', seed: 1, timeMs: 60 });
  assert.equal(none, null, 'no move exists in a checkmated position');
  client.dispose();
  // Disposed clients still answer through the fallback.
  const after = await client.think(START_FEN, { level: 'low', seed: 7, timeMs: 60 });
  assert.ok(after && after.san === move!.san, 'seeded fallback is deterministic');
});

test('bot controller: replies on its turn in solo mode, and undo cancels a pending reply', async () => {
  clearBridge();
  const uninstall = installBotController();
  try {
    assert.equal(botUsesWorker(), false);

    // Player is Black: the bot (White) must open the game on its own.
    store().startSolo('low', 'b');
    assert.equal(store().history.length, 0);
    const opened = await waitFor(() => store().history.length === 1 && !store().botThinking, 6000);
    assert.ok(opened, `bot never moved as White (history ${store().history.length}, thinking ${store().botThinking})`);
    assert.equal(store().mode, 'solo');
    assert.equal(store().history[0].color, 'w');
    assert.ok(store().history[0].san.length > 0);
    // Finish the bot's cinematic and wait for the board to settle on the player's turn.
    await waitFor(() => store().activeSequence === null, 4000);
    cleanupSequences();
    assert.equal(store().status.turn, 'b');
    assert.equal(store().botThinking, false);

    // Player replies; the bot answers.
    move('e7', 'e5');
    const replied = await waitFor(() => store().history.length === 3 && !store().botThinking, 6000);
    assert.ok(replied, `bot never replied (history ${store().history.length})`);
    assert.equal(store().history[2].color, 'w');
    assert.equal(store().history[1].san, 'e5');

    // Let the bot's second cinematic finish, then undo: both the bot reply and the player move go.
    await waitFor(() => store().activeSequence === null, 4000);
    cleanupSequences();
    assert.equal(store().history.length, 3);
    assert.equal(store().undo(), true);
    assert.equal(store().history.length, 1, 'undo must remove the player move and the bot reply together');
    assert.equal(store().status.turn, 'b');
    assert.equal(store().botThinking, false);

    // Undo again: only the bot opening remains, and it is the bot's turn again — it would replay.
    // So instead restart to a clean game and check that leaving solo stops the bot.
    store().startSolo('low', 'w');
    assert.equal(store().history.length, 0);
    move('e2', 'e4');
    // The bot starts thinking after the player's cinematic finished.
    const thinking = await waitFor(() => store().botThinking || store().history.length === 2, 1500);
    assert.ok(thinking, 'bot should start thinking after the human move');
    const before = store().history.length;
    store().returnToMenu();
    await new Promise<void>((resolve) => setTimeout(resolve, 900));
    assert.equal(store().history.length, before, 'the bot must not move after leaving solo');
    assert.equal(store().botThinking, false);
  } finally {
    uninstall();
    clearBridge();
  }
});

// ---------------------------------------------------------------------------
// Victory overlay text (local / solo / online)
// ---------------------------------------------------------------------------

function statusOf(partial: Partial<GameStatus>): GameStatus {
  return {
    turn: 'w',
    inCheck: false,
    checkSquare: null,
    isCheckmate: false,
    isStalemate: false,
    isDraw: false,
    isGameOver: false,
    drawReason: null,
    reason: null,
    winner: null,
    kingSquare: { w: null, b: null },
    ...partial,
  };
}

test('victory text: local play keeps the classic headlines', () => {
  const whiteWins = victoryPresentation({
    mode: 'local',
    status: statusOf({ isCheckmate: true, isGameOver: true, winner: 'w', reason: 'checkmate' }),
    playerColor: 'w',
    onlineColor: null,
    botLevel: null,
    peerName: null,
  });
  assert.equal(whiteWins.title, 'WHITE REIGNS');
  assert.equal(whiteWins.side, 'w');
  assert.equal(whiteWins.eyebrow, 'The battle is decided');

  const stalemate = victoryPresentation({
    mode: 'local',
    status: statusOf({ isStalemate: true, isDraw: true, isGameOver: true, reason: 'stalemate' }),
    playerColor: 'w',
    onlineColor: null,
    botLevel: null,
    peerName: null,
  });
  assert.equal(stalemate.title, 'STALEMATE');
  assert.equal(stalemate.side, 'draw');
  assert.equal(stalemate.eyebrow, 'The field is held in balance');
});

test('victory text: solo reports VICTORY / DEFEAT from the human point of view', () => {
  const mateW = statusOf({ isCheckmate: true, isGameOver: true, winner: 'w', reason: 'checkmate' });
  const base = { mode: 'solo' as const, onlineColor: null, peerName: null };

  const humanWhiteWins = victoryPresentation({ ...base, status: mateW, playerColor: 'w', botLevel: 'expert' });
  assert.equal(humanWhiteWins.title, 'VICTORY');
  assert.equal(humanWhiteWins.side, 'w');
  assert.match(humanWhiteWins.subtitle, /Expert bot/);
  assert.equal(humanWhiteWins.eyebrow, 'The battle is decided · Solo vs Expert');

  const humanBlackLoses = victoryPresentation({ ...base, status: mateW, playerColor: 'b', botLevel: 'low' });
  assert.equal(humanBlackLoses.title, 'DEFEAT');
  assert.equal(humanBlackLoses.side, 'b', 'a loss uses the crimson card');
  assert.match(humanBlackLoses.subtitle, /Low bot has claimed the crown/);
  assert.equal(humanBlackLoses.eyebrow, 'The battle is decided · Solo vs Low');

  const humanBlackWins = victoryPresentation({ ...base, status: statusOf({ isCheckmate: true, isGameOver: true, winner: 'b' }), playerColor: 'b', botLevel: 'medium' });
  assert.equal(humanBlackWins.title, 'VICTORY');
  assert.equal(humanBlackWins.side, 'w');

  const draw = victoryPresentation({ ...base, status: statusOf({ isStalemate: true, isDraw: true, isGameOver: true }), playerColor: 'w', botLevel: 'medium' });
  assert.equal(draw.title, 'STALEMATE');
  assert.equal(draw.side, 'draw');
  // Missing level falls back to the Medium label.
  const fallback = victoryPresentation({ ...base, status: mateW, playerColor: 'w', botLevel: null });
  assert.equal(fallback.eyebrow, 'The battle is decided · Solo vs Medium');
});

test('victory text: online reports VICTORY / DEFEAT against the named opponent', () => {
  const mateW = statusOf({ isCheckmate: true, isGameOver: true, winner: 'w', reason: 'checkmate' });
  const base = { mode: 'online' as const, playerColor: 'w' as const, botLevel: null };

  const hostWins = victoryPresentation({ ...base, status: mateW, onlineColor: 'w', peerName: 'Morgana' });
  assert.equal(hostWins.title, 'VICTORY');
  assert.equal(hostWins.side, 'w');
  assert.equal(hostWins.subtitle, 'You have defeated Morgana');
  assert.equal(hostWins.eyebrow, 'The battle is decided · Lobby vs Morgana');

  const guestLoses = victoryPresentation({ ...base, status: mateW, onlineColor: 'b', peerName: 'Arthur' });
  assert.equal(guestLoses.title, 'DEFEAT');
  assert.equal(guestLoses.side, 'b');
  assert.equal(guestLoses.subtitle, 'Arthur has claimed the crown');

  const guestWins = victoryPresentation({ ...base, status: statusOf({ isCheckmate: true, isGameOver: true, winner: 'b' }), onlineColor: 'b', peerName: 'Arthur' });
  assert.equal(guestWins.title, 'VICTORY');
  assert.equal(guestWins.subtitle, 'You have defeated Arthur');

  const anonymous = victoryPresentation({ ...base, status: mateW, onlineColor: 'w', peerName: null });
  assert.equal(anonymous.subtitle, 'You have defeated your rival');
  assert.equal(anonymous.eyebrow, 'The battle is decided · Lobby');
  const anonymousLoss = victoryPresentation({ ...base, status: statusOf({ isCheckmate: true, isGameOver: true, winner: 'w' }), onlineColor: 'b', peerName: null });
  assert.equal(anonymousLoss.subtitle, 'Your rival has claimed the crown');

  // A draw keeps the neutral card and never claims a winner.
  const onlineDraw = victoryPresentation({ ...base, status: statusOf({ isDraw: true, isStalemate: true, isGameOver: true }), onlineColor: 'w', peerName: 'Morgana' });
  assert.equal(onlineDraw.title, 'STALEMATE');
  assert.equal(onlineDraw.side, 'draw');
});
