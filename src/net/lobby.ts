// Online lobby controller: create / join a lobby by code and keep two browsers in sync.
//
// Transport: MQTT over WebSocket through a public broker (no server to deploy; works from Vercel's
// static hosting). The host owns the retained room document; both sides exchange move / rematch /
// leave events. chess.js validates every incoming move, so a corrupt or malicious message can
// never put an illegal position on the board — it is rejected and the guest re-syncs instead.
import { create } from 'zustand';
import { useGameStore } from '../game/gameState.ts';
import type { MoveInfo, PieceColor, PromotionPiece } from '../game/types.ts';
import { netBridge } from './bridge.ts';
import { MqttClient, type BrokerStatus, type MqttLink } from './mqttClient.ts';
import { MultiBrokerClient } from './multiBroker.ts';
import {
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
  type LobbyEvent,
  type LobbyTopics,
  type RoomSnapshot,
} from './lobbyProtocol.ts';

export type LobbyPhase = 'idle' | 'connecting' | 'waiting' | 'joining' | 'in-game' | 'ended' | 'error';
export type LobbyRole = 'host' | 'guest';

export interface LobbyState {
  phase: LobbyPhase;
  role: LobbyRole | null;
  code: string | null;
  myId: string | null;
  myName: string;
  myColor: PieceColor | null;
  peerName: string | null;
  /** Heuristic: the peer has been heard from recently. */
  peerOnline: boolean;
  broker: BrokerStatus;
  error: string | null;
  /** Shareable URL that opens the lobby with the code filled in. */
  shareUrl: string | null;
  room: RoomSnapshot | null;
  /** Rematch state for the victory overlay. */
  peerWantsRematch: boolean;
  iWantRematch: boolean;
  /** Game counter of the active match (increments on rematch). */
  gameId: number;
  /** Code typed on the join form (kept so the panel can prefill it). */
  joinCode: string;
  /** Short human status line for in-game connection chips. */
  connectionNote: string;
}

const initialState: LobbyState = {
  phase: 'idle',
  role: null,
  code: null,
  myId: null,
  myName: 'Commander',
  myColor: null,
  peerName: null,
  peerOnline: false,
  broker: 'idle',
  error: null,
  shareUrl: null,
  room: null,
  peerWantsRematch: false,
  iWantRematch: false,
  gameId: 0,
  joinCode: '',
  connectionNote: '',
};

export const useLobbyStore = create<LobbyState>()(() => ({ ...initialState }));

const HEARTBEAT_MS = 3000;
const GUEST_PING_MS = 2500;
const GUEST_SILENCE_LIMIT_MS = 30000;
const HOST_SILENCE_LIMIT_MS = 11000;
const JOIN_RETRY_MS = 1200;
const JOIN_TIMEOUT_MS = 12000;
/** How long a guest may wait for a first broker connection before giving up. */
const JOIN_CONNECT_TIMEOUT_MS = 18000;
const SNAPSHOT_DEBOUNCE_MS = 60;
const SESSION_KEY = 'war-of-kings-lobby-seat-v1';

interface SavedSeat {
  code: string;
  id: string;
  role: LobbyRole;
  name: string;
}

interface Session {
  token: number;
  role: LobbyRole;
  code: string;
  myId: string;
  myName: string;
  topics: LobbyTopics;
  client: MqttLink;
  room: RoomSnapshot | null;
  hostSeq: number;
  timers: ReturnType<typeof setInterval>[];
  joinTimer: ReturnType<typeof setInterval> | null;
  joinStartedAt: number;
  lastPeerHeard: number;
  lastHostHeard: number;
  admitted: boolean;
  gameId: number;
  snapshotTimer: ReturnType<typeof setTimeout> | null;
  joining: boolean;
  lastResyncAsk: number;
  closed: boolean;
}

let session: Session | null = null;
let sessionSeq = 0;
let suppressLeave = false;
let storeUnsub: (() => void) | null = null;

function patch(partial: Partial<LobbyState>): void {
  useLobbyStore.setState(partial);
}

function persistSeat(seat: SavedSeat | null): void {
  try {
    if (seat) sessionStorage.setItem(SESSION_KEY, JSON.stringify(seat));
    else sessionStorage.removeItem(SESSION_KEY);
  } catch {
    // storage unavailable — resume after reload simply won't work
  }
}

export function readSavedSeat(): SavedSeat | null {
  try {
    const raw = sessionStorage.getItem(SESSION_KEY);
    if (!raw) return null;
    const seat = JSON.parse(raw) as Partial<SavedSeat>;
    if (!seat || typeof seat.code !== 'string' || typeof seat.id !== 'string' || typeof seat.name !== 'string') return null;
    if (seat.role !== 'host' && seat.role !== 'guest') return null;
    if (!isValidLobbyCode(seat.code)) return null;
    return { code: seat.code, id: seat.id, role: seat.role, name: seat.name };
  } catch {
    return null;
  }
}

function brokerUrls(): string[] | undefined {
  const override = (globalThis as { __WOK_MQTT_URL__?: unknown }).__WOK_MQTT_URL__;
  return typeof override === 'string' && override ? [override] : undefined;
}

function shareUrlFor(code: string): string {
  try {
    const url = new URL(window.location.href);
    url.search = '';
    url.hash = '';
    url.searchParams.set('lobby', code);
    return url.toString();
  } catch {
    return `?lobby=${code}`;
  }
}

function clearTimers(s: Session): void {
  for (const t of s.timers) clearInterval(t);
  s.timers = [];
  if (s.joinTimer) clearInterval(s.joinTimer);
  s.joinTimer = null;
  if (s.snapshotTimer) clearTimeout(s.snapshotTimer);
  s.snapshotTimer = null;
}

function endSession(): void {
  const s = session;
  session = null;
  if (storeUnsub) {
    storeUnsub();
    storeUnsub = null;
  }
  netBridge.onLocalMove = undefined;
  netBridge.onRematchRequest = undefined;
  netBridge.onLeave = undefined;
  netBridge.onDesync = undefined;
  netBridge.onHostState = undefined;
  if (!s) return;
  s.closed = true;
  s.token = -1;
  clearTimers(s);
  s.client.close();
}

/** Closes the current lobby session and returns the lobby store to idle. */
export function resetLobby(): void {
  endSession();
  useLobbyStore.setState({ ...initialState, joinCode: useLobbyStore.getState().joinCode });
}

type OutgoingEvent = LobbyEvent extends infer E ? (E extends { v: number } ? Omit<E, 'v'> : never) : never;

function sendEv(s: Session, ev: OutgoingEvent): void {
  if (s.closed) return;
  s.client.publish(s.topics.ev, JSON.stringify({ v: LOBBY_PROTOCOL_VERSION, ...ev }));
}

function publishRoom(s: Session): void {
  if (s.closed || s.role !== 'host' || !s.room) return;
  s.hostSeq += 1;
  s.room = { ...s.room, updatedAt: Date.now(), hostSeq: s.hostSeq };
  s.client.publish(s.topics.room, JSON.stringify(s.room), true);
  if (session === s) patch({ room: s.room });
}

function scheduleRoomPublish(s: Session): void {
  if (s.closed || s.role !== 'host' || s.snapshotTimer) return;
  s.snapshotTimer = setTimeout(() => {
    s.snapshotTimer = null;
    publishRoom(s);
  }, SNAPSHOT_DEBOUNCE_MS);
}

function historySans(): string[] {
  return useGameStore.getState().history.map((h) => h.san);
}

function liveSession(token: number): Session | null {
  return session && session.token === token && !session.closed ? session : null;
}

/** Sends the local game store back to the menu without triggering the network `onLeave` hook. */
function navigateToMenuQuietly(): void {
  suppressLeave = true;
  try {
    useGameStore.getState().returnToMenu();
  } finally {
    suppressLeave = false;
  }
}

function failLobby(s: Session, message: string): void {
  if (s.closed) return;
  const token = s.token;
  endSession();
  if (useLobbyStore.getState().phase === 'in-game') navigateToMenuQuietly();
  persistSeat(null);
  patch({ phase: 'error', error: message, room: null, peerOnline: false, broker: 'idle', connectionNote: '' });
  void token;
}

// ---------------------------------------------------------------------------
// Host
// ---------------------------------------------------------------------------

function hostHandleEvent(s: Session, ev: LobbyEvent): void {
  const room = s.room;
  if (!room) return;
  if (ev.from === s.myId) return;

  if (ev.type === 'join') {
    const name = sanitizeName(ev.name);
    if (room.guestId === ev.from && (room.status === 'playing' || room.status === 'over')) {
      // The seated guest came back (reconnect / page reload): re-send a welcome and the room doc.
      s.lastPeerHeard = Date.now();
      sendEv(s, { type: 'welcome', from: s.myId, to: ev.from, gameId: room.gameId, color: 'b' });
      publishRoom(s);
      patch({ peerOnline: true });
      return;
    }
    if (room.status === 'playing' || room.status === 'over') {
      sendEv(s, { type: 'full', from: s.myId, to: ev.from });
      return;
    }
    // Room is open: seat the guest and start the match.
    s.admitted = true;
    s.gameId = 1;
    s.room = { ...room, guestId: ev.from, guestName: name, seats: { w: s.myId, b: ev.from }, status: 'playing', gameId: 1, moves: [], rematch: { w: false, b: false } };
    s.lastPeerHeard = Date.now();
    publishRoom(s);
    sendEv(s, { type: 'welcome', from: s.myId, to: ev.from, gameId: 1, color: 'b' });
    patch({ phase: 'in-game', peerName: name, peerOnline: true, gameId: 1, peerWantsRematch: false, iWantRematch: false, connectionNote: '' });
    useGameStore.getState().startOnline('w');
    return;
  }

  if (ev.from !== room.guestId) return; // only the seated guest may talk to the host
  s.lastPeerHeard = Date.now();
  if (!s.closed && !useLobbyStore.getState().peerOnline) patch({ peerOnline: true, connectionNote: '' });

  if (ev.type === 'ping') return;

  if (ev.type === 'move') {
    if (ev.gameId !== s.gameId) return;
    const verdict = classifyMovePly(useGameStore.getState().history.length, ev.ply);
    if (verdict === 'duplicate') return; // already applied
    if (verdict === 'gap') {
      // We missed something: ask the guest to repeat its last move, and publish our position.
      sendEv(s, { type: 'resync', from: s.myId, to: ev.from });
      publishRoom(s);
      return;
    }
    const result = useGameStore.getState().applyRemoteMove({
      from: ev.fromSq,
      to: ev.toSq,
      promotion: ev.promotion as PromotionPiece | undefined,
      san: ev.san,
    });
    if (result === 'queued') {
      // The host's own cinematic is still running: the move is applied when it completes.
      // (A retry from the guest while it waits in the queue is de-duplicated by the store.)
      return;
    }
    s.room = { ...s.room!, moves: historySans() };
    scheduleRoomPublish(s);
    return;
  }

  if (ev.type === 'rematch') {
    if (ev.gameId !== s.gameId || !s.room || s.room.status !== 'over') return;
    if (s.room && !s.room.rematch.b) {
      s.room = { ...s.room, rematch: { ...s.room.rematch, b: true } };
      patch({ peerWantsRematch: true });
      publishRoom(s);
      hostMaybeStartRematch(s);
    }
    return;
  }

  if (ev.type === 'resync') {
    // Guest is behind or unsure: push the authoritative room document.
    if (s.room) s.room = { ...s.room, moves: useGameStore.getState().mode === 'online' ? historySans() : s.room.moves };
    publishRoom(s);
    return;
  }

  if (ev.type === 'leave') {
    hostGuestLeft(s);
    return;
  }
}

function hostGuestLeft(s: Session): void {
  if (!s.room) return;
  const wasPlaying = s.room.status === 'playing' || s.room.status === 'over';
  s.room = {
    ...s.room,
    guestId: null,
    guestName: null,
    seats: { w: s.myId, b: null },
    status: 'waiting',
    gameId: 0,
    moves: [],
    rematch: { w: false, b: false },
  };
  s.admitted = false;
  s.joining = true;
  s.gameId = 0;
  publishRoom(s);
  patch({ phase: 'waiting', peerName: null, peerOnline: false, gameId: 0, peerWantsRematch: false, iWantRematch: false, connectionNote: '' });
  if (wasPlaying && useGameStore.getState().mode === 'online') navigateToMenuQuietly();
}

function hostMaybeStartRematch(s: Session): void {
  const room = s.room;
  if (!room || room.status !== 'over') return;
  if (!room.rematch.w || !room.rematch.b) return;
  s.gameId += 1;
  s.room = { ...room, gameId: s.gameId, moves: [], rematch: { w: false, b: false }, status: 'playing' };
  publishRoom(s);
  patch({ gameId: s.gameId, peerWantsRematch: false, iWantRematch: false });
  useGameStore.getState().confirmRematch();
}

function hostSyncRoomFromStore(s: Session): void {
  if (!s.room || s.closed) return;
  const game = useGameStore.getState();
  if (game.mode !== 'online') return;
  const moves = historySans();
  const over = game.phase === 'gameover' || game.showVictory;
  const status: RoomSnapshot['status'] = over ? 'over' : s.room.status === 'over' ? 'playing' : s.room.status;
  if (s.room.status !== 'playing' && s.room.status !== 'over') return; // waiting / closed keep their status
  const changed = status !== s.room.status || moves.length !== s.room.moves.length;
  if (!changed) return;
  s.room = { ...s.room, status, moves };
  scheduleRoomPublish(s);
}

function hostOnLocalMove(s: Session, move: MoveInfo): void {
  if (s.closed || !s.room || !s.room.guestId || s.room.status !== 'playing') return;
  const ply = useGameStore.getState().history.length;
  sendEv(s, {
    type: 'move',
    from: s.myId,
    to: s.room.guestId,
    gameId: s.gameId,
    ply,
    fromSq: move.from,
    toSq: move.to,
    promotion: move.promotion,
    san: move.san,
  });
  s.room = { ...s.room, moves: historySans() };
  scheduleRoomPublish(s);
}

function startHost(code: string, id: string, name: string, resume: boolean): void {
  endSession();
  const token = (sessionSeq += 1);
  const topics = lobbyTopics(code);
  let pendingRoom: RoomSnapshot = {
    v: LOBBY_PROTOCOL_VERSION,
    type: 'room',
    code,
    hostId: id,
    hostName: name,
    guestId: null,
    guestName: null,
    status: 'waiting',
    gameId: 0,
    moves: [],
    seats: { w: id, b: null },
    rematch: { w: false, b: false },
    updatedAt: Date.now(),
    hostSeq: 0,
  };

  const handlers = {
    onStatus: (status: BrokerStatus) => {
      const s = liveSession(token);
      if (!s) return;
      patch({ broker: status });
    },
    onMessage: (topic: string, payload: string) => {
      const s = liveSession(token);
      if (!s) return;
      if (topic === topics.room) {
        if (s.role !== 'host' || !s.joining) return;
        // While resuming we only listen; once live, our own retained doc echoes back — ignore.
        const snap = parseRoomSnapshot(payload);
        if (!snap || snap.hostId !== s.myId) return;
        if (s.room && s.room.hostSeq > 0) return;
        s.room = snap;
        return;
      }
      if (topic === topics.ev) {
        const ev = parseLobbyEvent(payload);
        if (ev) hostHandleEvent(s, ev);
      }
    },
  };
  // The host is mirrored on every relay so a guest meets it on whichever broker answered for it.
  // (A test override pins both sides to a single URL.)
  const override = brokerUrls();
  const client: MqttLink = override ? new MqttClient({ urls: override, ...handlers }) : new MultiBrokerClient({ ...handlers });

  const s: Session = {
    token,
    role: 'host',
    code,
    myId: id,
    myName: name,
    topics,
    client,
    room: pendingRoom,
    hostSeq: 0,
    timers: [],
    joinTimer: null,
    joinStartedAt: Date.now(),
    lastPeerHeard: Date.now(),
    lastHostHeard: Date.now(),
    admitted: false,
    gameId: 0,
    snapshotTimer: null,
    joining: true,
    lastResyncAsk: 0,
    closed: false,
  };
  session = s;

  patch({
    phase: 'connecting',
    role: 'host',
    code,
    myId: id,
    myName: name,
    myColor: 'w',
    peerName: null,
    peerOnline: false,
    broker: 'connecting',
    error: null,
    shareUrl: shareUrlFor(code),
    room: pendingRoom,
    peerWantsRematch: false,
    iWantRematch: false,
    gameId: 0,
    joinCode: code,
    connectionNote: '',
  });

  client.subscribe([topics.room, topics.ev]);

  netBridge.onLocalMove = (move) => {
    const live = liveSession(token);
    if (live) hostOnLocalMove(live, move);
  };
  netBridge.onRematchRequest = () => {
    const live = liveSession(token);
    if (!live || !live.room || live.room.status !== 'over') return;
    live.room = { ...live.room, rematch: { ...live.room.rematch, w: true } };
    patch({ iWantRematch: true });
    publishRoom(live);
    hostMaybeStartRematch(live);
  };
  netBridge.onLeave = () => {
    if (suppressLeave) return;
    const live = liveSession(token);
    if (live) hostClose(live);
  };
  netBridge.onDesync = () => {
    const live = liveSession(token);
    if (live && live.room) {
      live.room = { ...live.room, moves: historySans() };
      publishRoom(live);
    }
  };

  storeUnsub = useGameStore.subscribe(() => {
    const live = liveSession(token);
    if (live) hostSyncRoomFromStore(live);
  });

  client.start();

  // After connecting: when resuming, give the broker a moment to deliver the retained room doc.
  const startPublishing = () => {
    if (s.closed) return;
    s.joining = false;
    s.admitted = false;
    if (s.room && s.room.hostSeq > 0 && s.room.status !== 'closed') {
      // Adopted the previous room document after a reload.
      s.hostSeq = s.room.hostSeq;
      if (s.room.status === 'playing' || s.room.status === 'over') {
        s.gameId = s.room.gameId;
        patch({ phase: 'in-game', peerName: s.room.guestName, peerOnline: true, gameId: s.gameId, peerWantsRematch: s.room.rematch.b, iWantRematch: s.room.rematch.w });
        useGameStore.getState().startOnline('w');
        useGameStore.getState().syncFromHistory(s.room.moves);
      } else {
        s.room = { ...s.room, guestId: null, guestName: null, seats: { w: id, b: null }, status: 'waiting', gameId: 0, moves: [], rematch: { w: false, b: false } };
        publishRoom(s);
        patch({ phase: 'waiting', room: s.room });
      }
    } else {
      s.room = { ...pendingRoom, updatedAt: Date.now() };
      publishRoom(s);
      patch({ phase: 'waiting', room: s.room });
    }
    s.timers.push(
      setInterval(() => {
        const live = liveSession(token);
        if (!live || !live.room) return;
        if (live.room.status === 'waiting') publishRoom(live);
        else if (live.room.status === 'playing' || live.room.status === 'over') {
          // Heartbeat also carries the latest move list.
          publishRoom(live);
          const quiet = Date.now() - live.lastPeerHeard;
          if (quiet > GUEST_SILENCE_LIMIT_MS && live.room.guestId) {
            // The guest vanished: free the seat for someone else.
            hostGuestLeft(live);
          } else if (quiet > HOST_SILENCE_LIMIT_MS && useLobbyStore.getState().peerOnline) {
            patch({ peerOnline: false, connectionNote: 'Opponent connection lost — waiting for them to return…' });
          }
        }
      }, HEARTBEAT_MS),
    );
  };

  const whenConnected = (cb: () => void) => {
    const check = setInterval(() => {
      if (s.closed) {
        clearInterval(check);
        return;
      }
      if (s.client.currentStatus === 'connected') {
        clearInterval(check);
        cb();
      }
    }, 40);
    s.timers.push(check);
  };
  whenConnected(() => {
    if (resume) setTimeout(() => startPublishing(), 900);
    else startPublishing();
  });
}

function hostClose(s: Session): void {
  if (s.closed) return;
  if (s.room) {
    s.room = { ...s.room, status: 'closed' };
    publishRoom(s);
    if (s.room.guestId) sendEv(s, { type: 'leave', from: s.myId, to: s.room.guestId });
  }
  persistSeat(null);
  const token = s.token;
  // Give the broker a moment to flush the final messages before closing the socket.
  setTimeout(() => {
    endSession();
    if (useLobbyStore.getState().phase !== 'idle') useLobbyStore.setState({ ...initialState, joinCode: '' });
  }, 60);
  void token;
}

// ---------------------------------------------------------------------------
// Guest
// ---------------------------------------------------------------------------

function guestRepublishLastMove(s: Session): void {
  if (!s.room) return;
  const game = useGameStore.getState();
  if (game.mode !== 'online') return;
  const last = game.history[game.history.length - 1];
  if (!last || last.color !== 'b') return;
  sendEv(s, {
    type: 'move',
    from: s.myId,
    to: s.room.hostId,
    gameId: s.gameId,
    ply: game.history.length,
    fromSq: last.from,
    toSq: last.to,
    promotion: last.promotion,
    san: last.san,
  });
}

function guestRequestResync(s: Session): void {
  if (!s.room) return;
  sendEv(s, { type: 'resync', from: s.myId, to: s.room.hostId });
}

function guestHandleRoom(s: Session, snap: RoomSnapshot): void {
  if (snap.code !== s.code) return;
  s.lastHostHeard = Date.now();
  const prev = s.room;
  s.room = snap;
  patch({ room: snap, broker: s.client.currentStatus });

  if (snap.status === 'closed') {
    const msg = s.admitted ? 'The host has left the lobby.' : 'That lobby was closed by its host.';
    failLobby(s, msg);
    return;
  }

  if (snap.guestId !== s.myId) {
    if (!s.admitted && snap.guestId && (snap.status === 'playing' || snap.status === 'over')) {
      failLobby(s, 'That lobby is already in a match.');
    }
    return;
  }

  // We are seated.
  if (!s.admitted) {
    s.admitted = true;
    if (s.joinTimer) {
      clearInterval(s.joinTimer);
      s.joinTimer = null;
    }
    s.gameId = snap.gameId || 1;
    const hostName = snap.hostName;
    patch({ phase: 'in-game', peerName: hostName, peerOnline: true, gameId: s.gameId, peerWantsRematch: false, iWantRematch: false, connectionNote: '' });
    useGameStore.getState().startOnline('b');
    if (snap.moves.length > 0) useGameStore.getState().syncFromHistory(snap.moves);
    persistSeat({ code: s.code, id: s.myId, role: 'guest', name: s.myName });
    return;
  }

  // Already seated: follow new games / resyncs.
  const game = useGameStore.getState();
  if (snap.gameId > s.gameId) {
    s.gameId = snap.gameId;
    patch({ gameId: s.gameId, peerWantsRematch: false, iWantRematch: false, phase: 'in-game' });
    game.confirmRematch();
    if (snap.moves.length > 0) game.syncFromHistory(snap.moves);
    return;
  }
  if (snap.gameId === s.gameId && snap.status === 'playing') {
    const mine = game.mode === 'online' ? game.history.length : 0;
    if (snap.moves.length > mine && !game.activeSequence && !game.pendingPromotion) {
      game.syncFromHistory(snap.moves);
    }
  }
  if (snap.status === 'over') {
    const wants = Boolean(snap.rematch.w);
    if (wants !== useLobbyStore.getState().peerWantsRematch) patch({ peerWantsRematch: wants });
  } else if (prev && prev.status === 'over' && snap.status === 'playing' && snap.gameId === s.gameId) {
    patch({ peerWantsRematch: false });
  }
}

function guestHandleEvent(s: Session, ev: LobbyEvent): void {
  if (ev.to !== s.myId) return;
  if (ev.type === 'full') {
    failLobby(s, 'That lobby is already in a match.');
    return;
  }
  if (ev.type === 'welcome') {
    s.lastHostHeard = Date.now();
    if (!s.admitted) guestRequestResync(s); // pull the room document right away
    return;
  }
  if (!s.admitted) return;
  const hostId = s.room?.hostId;
  if (ev.from !== hostId) return;
  s.lastHostHeard = Date.now();

  if (ev.type === 'move') {
    if (ev.gameId !== s.gameId) return;
    const verdict = classifyMovePly(useGameStore.getState().history.length, ev.ply);
    if (verdict === 'duplicate') return; // already applied
    if (verdict === 'gap') {
      guestRequestResync(s);
      return;
    }
    const result = useGameStore.getState().applyRemoteMove({
      from: ev.fromSq,
      to: ev.toSq,
      promotion: ev.promotion as PromotionPiece | undefined,
      san: ev.san,
    });
    if (result === 'rejected') guestRequestResync(s);
    return;
  }
  if (ev.type === 'rematch') {
    if (ev.gameId !== s.gameId) return;
    if (!useLobbyStore.getState().peerWantsRematch) patch({ peerWantsRematch: true });
    return;
  }
  if (ev.type === 'resync') {
    guestRepublishLastMove(s);
    return;
  }
  if (ev.type === 'leave') {
    failLobby(s, 'The host has left the lobby.');
    return;
  }
}

function guestOnLocalMove(s: Session, move: MoveInfo): void {
  if (s.closed || !s.room || !s.admitted) return;
  sendEv(s, {
    type: 'move',
    from: s.myId,
    to: s.room.hostId,
    gameId: s.gameId,
    ply: useGameStore.getState().history.length,
    fromSq: move.from,
    toSq: move.to,
    promotion: move.promotion,
    san: move.san,
  });
}

function startGuest(code: string, id: string, name: string): void {
  endSession();
  const token = (sessionSeq += 1);
  const topics = lobbyTopics(code);

  const handlers = {
    onStatus: (status: BrokerStatus) => {
      const s = liveSession(token);
      if (!s) return;
      patch({ broker: status });
    },
    onMessage: (topic: string, payload: string) => {
      const s = liveSession(token);
      if (!s) return;
      if (topic === topics.room) {
        const snap = parseRoomSnapshot(payload);
        if (snap) guestHandleRoom(s, snap);
        return;
      }
      if (topic === topics.ev) {
        const ev = parseLobbyEvent(payload);
        if (ev) guestHandleEvent(s, ev);
      }
    },
  };
  // Like the host, the guest listens and publishes on every relay: a dropped link to one broker
  // then does not stall the match. Duplicates are harmless — a repeated move is classified as a
  // duplicate by ply, repeated joins / welcomes / full / leave are idempotent, and a repeated room
  // snapshot only syncs when it is ahead of the local position.
  // (A test override pins both sides to a single URL.)
  const override = brokerUrls();
  const client: MqttLink = override ? new MqttClient({ urls: override, ...handlers }) : new MultiBrokerClient({ ...handlers });

  const s: Session = {
    token,
    role: 'guest',
    code,
    myId: id,
    myName: name,
    topics,
    client,
    room: null,
    hostSeq: 0,
    timers: [],
    joinTimer: null,
    joinStartedAt: Date.now(),
    lastPeerHeard: 0,
    lastHostHeard: Date.now(),
    admitted: false,
    gameId: 0,
    snapshotTimer: null,
    joining: true,
    lastResyncAsk: 0,
    closed: false,
  };
  session = s;

  patch({
    phase: 'joining',
    role: 'guest',
    code,
    myId: id,
    myName: name,
    myColor: 'b',
    peerName: null,
    peerOnline: false,
    broker: 'connecting',
    error: null,
    shareUrl: null,
    room: null,
    peerWantsRematch: false,
    iWantRematch: false,
    gameId: 0,
    joinCode: code,
    connectionNote: '',
  });

  client.subscribe([topics.room, topics.ev]);

  netBridge.onLocalMove = (move) => {
    const live = liveSession(token);
    if (live) guestOnLocalMove(live, move);
  };
  netBridge.onRematchRequest = () => {
    const live = liveSession(token);
    if (!live || !live.admitted || !live.room) return;
    if (useGameStore.getState().phase !== 'gameover') return;
    patch({ iWantRematch: true });
    sendEv(live, { type: 'rematch', from: live.myId, to: live.room.hostId, gameId: live.gameId });
  };
  netBridge.onLeave = () => {
    if (suppressLeave) return;
    const live = liveSession(token);
    if (live && live.room) sendEv(live, { type: 'leave', from: live.myId, to: live.room.hostId });
    persistSeat(null);
    setTimeout(() => {
      endSession();
      if (useLobbyStore.getState().phase !== 'idle') useLobbyStore.setState({ ...initialState, joinCode: '' });
    }, 40);
  };
  netBridge.onDesync = () => {
    const live = liveSession(token);
    if (live) guestRequestResync(live);
  };

  client.start();

  // Join loop: keep knocking until the host answers with a seat (or time out).
  const knock = () => {
    if (s.closed || s.admitted) return;
    sendEv(s, { type: 'join', from: s.myId, name: s.myName });
  };
  const joinStartedAt = Date.now();
  const knockStart = setInterval(() => {
    if (s.client.currentStatus === 'connected') {
      clearInterval(knockStart);
      // The answer window starts once we are actually on a broker.
      s.joinStartedAt = Date.now();
      knock();
      s.joinTimer = setInterval(() => {
        if (s.closed || s.admitted) return;
        if (Date.now() - s.joinStartedAt > JOIN_TIMEOUT_MS) {
          failLobby(s, `No lobby answered with code ${s.code}. Check the code — the host may have left.`);
          return;
        }
        knock();
      }, JOIN_RETRY_MS);
    } else if (Date.now() - joinStartedAt > JOIN_CONNECT_TIMEOUT_MS) {
      clearInterval(knockStart);
      failLobby(s, 'Could not reach the relay server. Check your connection and try again.');
    }
  }, 60);
  s.timers.push(knockStart);

  // Guest heartbeat + host liveness watch.
  s.timers.push(
    setInterval(() => {
      const live = liveSession(token);
      if (!live || !live.admitted || !live.room) return;
      sendEv(live, { type: 'ping', from: live.myId, to: live.room.hostId });
      const silent = Date.now() - live.lastHostHeard;
      if (silent > HOST_SILENCE_LIMIT_MS) {
        if (useLobbyStore.getState().peerOnline) patch({ peerOnline: false, connectionNote: 'Connection to the host is unstable — reconnecting…' });
        if (silent > HOST_SILENCE_LIMIT_MS && Date.now() - live.lastResyncAsk > 5000) {
          live.lastResyncAsk = Date.now();
          guestRequestResync(live);
        }
      } else if (!useLobbyStore.getState().peerOnline && useLobbyStore.getState().phase === 'in-game') {
        patch({ peerOnline: true, connectionNote: '' });
      }
    }, GUEST_PING_MS),
  );
}

// ---------------------------------------------------------------------------
// Public API
// ---------------------------------------------------------------------------

/** Hosts a new lobby (or resumes the saved one after a page reload). */
export function createLobby(name?: string): void {
  const myName = sanitizeName(name);
  const code = generateLobbyCode();
  const id = randomId();
  patch({ joinCode: code });
  try {
    const seat: SavedSeat = { code, id, role: 'host', name: myName };
    sessionStorage.setItem(SESSION_KEY, JSON.stringify(seat));
  } catch {
    // ignore
  }
  startHost(code, id, myName, false);
}

/** Joins an existing lobby by code. Returns false (and sets an error) for malformed codes. */
export function joinLobby(input: string, name?: string): boolean {
  const code = normalizeLobbyCode(input);
  if (!code) {
    useLobbyStore.setState({ phase: 'error', error: "That code doesn't look right — lobby codes are 6 letters and digits.", joinCode: input ?? '' });
    return false;
  }
  const myName = sanitizeName(name);
  const id = randomId();
  try {
    const seat: SavedSeat = { code, id, role: 'guest', name: myName };
    sessionStorage.setItem(SESSION_KEY, JSON.stringify(seat));
  } catch {
    // ignore
  }
  startGuest(code, id, myName);
  return true;
}

/** Resumes a lobby seat saved before a page reload (same tab). */
export function resumeSavedLobby(): boolean {
  const seat = readSavedSeat();
  if (!seat) return false;
  if (seat.role === 'host') startHost(seat.code, seat.id, seat.name, true);
  else startGuest(seat.code, seat.id, seat.name);
  return true;
}

/** Leaves a lobby that has not started yet (host: closes the room; guest: stops knocking). */
export function cancelLobby(): void {
  const s = session;
  if (!s) {
    patch({ ...initialState, joinCode: useLobbyStore.getState().joinCode });
    return;
  }
  if (s.role === 'host') {
    hostClose(s);
  } else {
    if (s.room && s.admitted) sendEv(s, { type: 'leave', from: s.myId, to: s.room.hostId });
    persistSeat(null);
    setTimeout(() => {
      endSession();
      useLobbyStore.setState({ ...initialState, joinCode: '' });
    }, 40);
  }
}

/** True while a lobby session is active (waiting, joining or in a match). */
export function hasLobbySession(): boolean {
  return session !== null && !session.closed;
}

/** True when the local player is seated in an online match. */
export function inOnlineMatch(): boolean {
  return session !== null && !session.closed && session.admitted && useLobbyStore.getState().phase === 'in-game';
}

// Debug / test helpers -------------------------------------------------------

export function lobbyDebugInfo(): {
  phase: LobbyPhase;
  role: LobbyRole | null;
  code: string | null;
  myId: string | null;
  myColor: PieceColor | null;
  peerName: string | null;
  peerOnline: boolean;
  broker: BrokerStatus;
  error: string | null;
  gameId: number;
  peerWantsRematch: boolean;
  iWantRematch: boolean;
  room: RoomSnapshot | null;
  shareUrl: string | null;
  joinCode: string;
  admitted: boolean;
  socket: boolean;
} {
  const st = useLobbyStore.getState();
  const s = session;
  return {
    phase: st.phase,
    role: st.role,
    code: st.code,
    myId: st.myId,
    myColor: st.myColor,
    peerName: st.peerName,
    peerOnline: st.peerOnline,
    broker: s ? s.client.currentStatus : st.broker,
    error: st.error,
    gameId: st.gameId,
    peerWantsRematch: st.peerWantsRematch,
    iWantRematch: st.iWantRematch,
    room: st.room,
    shareUrl: st.shareUrl,
    joinCode: st.joinCode,
    admitted: Boolean(s?.admitted),
    socket: Boolean(s && s.client.currentStatus === 'connected'),
  };
}

export function setJoinCode(code: string): void {
  patch({ joinCode: code.slice(0, 12).toUpperCase() });
}

