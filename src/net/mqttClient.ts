// Tiny MQTT-over-WebSocket client (QoS 0) used as the lobby transport.
// It connects to the first reachable public broker, resubscribes after reconnects, keeps the
// connection alive with PINGREQ and keeps the latest queued payload per topic while offline.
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
} from './mqttCodec.ts';

/** Public MQTT brokers with a WebSocket endpoint. No account or key is needed. */
export const DEFAULT_BROKERS = ['wss://broker.emqx.io:8084/mqtt', 'wss://broker.hivemq.com:8884/mqtt'];

export type BrokerStatus = 'idle' | 'connecting' | 'connected' | 'reconnecting' | 'offline';

/** The broker-facing surface shared by the single-broker client and the host's multi-broker link. */
export interface MqttLink {
  readonly currentStatus: BrokerStatus;
  readonly brokerUrl: string;
  start(): void;
  subscribe(topics: string[]): void;
  unsubscribe(topics: string[]): void;
  publish(topic: string, payload: string, retain?: boolean): void;
  close(): void;
}

export interface MqttClientOptions {
  /** Single broker URL override (otherwise the candidate list is tried in order). */
  url?: string;
  urls?: string[];
  clientId?: string;
  onMessage: (topic: string, payload: string, retain: boolean) => void;
  onStatus?: (status: BrokerStatus) => void;
}

const CONNECT_TIMEOUT_MS = 7000;
const PING_INTERVAL_MS = 20000;
const SILENCE_LIMIT_MS = 65000;
const RETRY_DELAYS_MS = [1500, 3000, 6000, 12000, 20000];

function randomClientId(): string {
  const alphabet = 'abcdefghijklmnopqrstuvwxyz0123456789';
  let id = 'wok-';
  for (let i = 0; i < 12; i += 1) id += alphabet[Math.floor(Math.random() * alphabet.length)];
  return id;
}

export class MqttClient implements MqttLink {
  private readonly urls: string[];
  private readonly clientId: string;
  private readonly onMessage: (topic: string, payload: string, retain: boolean) => void;
  private readonly onStatus: (status: BrokerStatus) => void;
  private ws: WebSocket | null = null;
  private rx = new Uint8Array(0);
  private status: BrokerStatus = 'idle';
  private urlIndex = 0;
  private attempt = 0;
  private packetSeq = 0;
  private subscriptions = new Set<string>();
  private queued = new Map<string, { payload: string; retain: boolean }>();
  private connectTimer: ReturnType<typeof setTimeout> | null = null;
  private retryTimer: ReturnType<typeof setTimeout> | null = null;
  private pingTimer: ReturnType<typeof setInterval> | null = null;
  private lastHeard = 0;
  private closed = false;
  private connectedOnce = false;
  private connectNonce = 0;

  constructor(opts: MqttClientOptions) {
    this.urls = (opts.urls && opts.urls.length > 0 ? opts.urls : opts.url ? [opts.url] : DEFAULT_BROKERS).slice();
    this.clientId = opts.clientId ?? randomClientId();
    this.onMessage = opts.onMessage;
    this.onStatus = opts.onStatus ?? (() => undefined);
  }

  get currentStatus(): BrokerStatus {
    return this.status;
  }

  get brokerUrl(): string {
    return this.urls[this.urlIndex % this.urls.length];
  }

  private setStatus(status: BrokerStatus): void {
    if (this.status === status) return;
    this.status = status;
    this.onStatus(status);
  }

  /** Starts connecting (and keeps retrying until `close()` is called). */
  start(): void {
    if (this.closed) return;
    this.connectNonce += 1;
    this.open(this.connectNonce);
  }

  /** Restarts from the beginning of the broker list (e.g. after the browser comes back online). */
  retryNow(): void {
    if (this.closed) return;
    if (this.retryTimer) {
      clearTimeout(this.retryTimer);
      this.retryTimer = null;
    }
    if (this.status === 'connected' || this.status === 'connecting') return;
    this.attempt = 0;
    this.start();
  }

  private open(nonce: number): void {
    if (this.closed || nonce !== this.connectNonce) return;
    this.teardownSocket();
    if (typeof WebSocket === 'undefined') {
      this.setStatus('offline');
      return;
    }
    if (!this.connectedOnce && this.attempt === 0) this.setStatus('connecting');
    else if (this.status !== 'connecting') this.setStatus('reconnecting');
    const url = this.brokerUrl;
    let ws: WebSocket;
    try {
      ws = new WebSocket(url, 'mqtt');
    } catch {
      this.failAttempt(nonce);
      return;
    }
    ws.binaryType = 'arraybuffer';
    this.ws = ws;
    this.rx = new Uint8Array(0);
    let opened = false;

    this.connectTimer = setTimeout(() => {
      // No CONNACK in time: give up on this broker.
      if (this.ws === ws && this.status !== 'connected') {
        try {
          ws.close();
        } catch {
          // ignore
        }
        this.failAttempt(nonce);
      }
    }, CONNECT_TIMEOUT_MS);

    ws.onopen = () => {
      if (this.ws !== ws || nonce !== this.connectNonce) return;
      opened = true;
      ws.send(encodeConnect(this.clientId, 60));
    };
    ws.onmessage = (event) => {
      if (this.ws !== ws || nonce !== this.connectNonce) return;
      this.lastHeard = Date.now();
      const data = typeof event.data === 'string' ? new TextEncoder().encode(event.data) : new Uint8Array(event.data as ArrayBuffer);
      const merged = new Uint8Array(this.rx.length + data.length);
      merged.set(this.rx, 0);
      merged.set(data, this.rx.length);
      const { packets, rest } = decodePackets(merged);
      this.rx = rest.slice();
      for (const p of packets) this.handlePacket(ws, p, nonce);
    };
    ws.onerror = () => {
      if (this.ws !== ws) return;
      if (this.status !== 'connected') this.failAttempt(nonce);
    };
    ws.onclose = () => {
      if (this.ws !== ws || nonce !== this.connectNonce) return;
      void opened;
      if (this.status === 'connected') {
        // Connection dropped after being established.
        this.ws = null;
        this.clearConnectTimer();
        this.stopPing();
        this.setStatus('reconnecting');
        this.scheduleRetry();
      } else {
        this.failAttempt(nonce);
      }
    };
  }

  private handlePacket(ws: WebSocket, p: DecodedPacket, nonce: number): void {
    if (p.type === MQTT_TYPE.CONNACK) {
      if (p.returnCode === 0) {
        this.clearConnectTimer();
        this.attempt = 0;
        const wasReconnect = this.connectedOnce;
        this.connectedOnce = true;
        this.setStatus('connected');
        // Re-subscribe (also refreshes retained snapshots) and flush queued publishes.
        if (this.subscriptions.size > 0) this.sendSubscribe([...this.subscriptions]);
        for (const [topic, msg] of this.queued) {
          ws.send(encodePublish(topic, msg.payload, msg.retain));
        }
        this.queued.clear();
        this.startPing(nonce);
        void wasReconnect;
      } else {
        this.failAttempt(nonce);
      }
    } else if (p.type === MQTT_TYPE.PUBLISH && p.topic) {
      this.onMessage(p.topic, decodeText(p.payload), Boolean(p.retain));
    } else if (p.type === MQTT_TYPE.PINGRESP) {
      this.lastHeard = Date.now();
    }
  }

  private failAttempt(nonce: number): void {
    if (nonce !== this.connectNonce || this.closed) return;
    this.clearConnectTimer();
    this.stopPing();
    this.teardownSocket();
    if (this.urls.length > 1) {
      // Try the next broker immediately, then back off once every broker has been tried.
      this.urlIndex = (this.urlIndex + 1) % this.urls.length;
      if (this.urlIndex !== 0) {
        this.open(nonce);
        return;
      }
    } else {
      this.urlIndex = 0;
    }
    if (this.status !== 'reconnecting' || !this.connectedOnce) this.setStatus(this.connectedOnce ? 'reconnecting' : 'offline');
    this.scheduleRetry();
  }

  private scheduleRetry(): void {
    if (this.closed || this.retryTimer) return;
    const delay = RETRY_DELAYS_MS[Math.min(this.attempt, RETRY_DELAYS_MS.length - 1)];
    this.attempt += 1;
    const nonce = (this.connectNonce += 1);
    this.retryTimer = setTimeout(() => {
      this.retryTimer = null;
      this.open(nonce);
    }, delay);
  }

  private startPing(nonce: number): void {
    this.stopPing();
    this.lastHeard = Date.now();
    this.pingTimer = setInterval(() => {
      if (this.closed || nonce !== this.connectNonce) return;
      const ws = this.ws;
      if (!ws || ws.readyState !== 1) return;
      if (Date.now() - this.lastHeard > SILENCE_LIMIT_MS) {
        // The broker stopped answering: drop the socket and reconnect.
        try {
          ws.close();
        } catch {
          // ignore
        }
        return;
      }
      try {
        ws.send(encodePingreq());
      } catch {
        // the close handler will take over
      }
    }, PING_INTERVAL_MS);
  }

  private stopPing(): void {
    if (this.pingTimer) clearInterval(this.pingTimer);
    this.pingTimer = null;
  }

  private clearConnectTimer(): void {
    if (this.connectTimer) clearTimeout(this.connectTimer);
    this.connectTimer = null;
  }

  private teardownSocket(): void {
    const ws = this.ws;
    this.ws = null;
    if (ws) {
      ws.onopen = null;
      ws.onmessage = null;
      ws.onerror = null;
      ws.onclose = null;
      try {
        ws.close();
      } catch {
        // ignore
      }
    }
  }

  private sendSubscribe(topics: string[]): void {
    const ws = this.ws;
    if (!ws || ws.readyState !== 1) return;
    const id = (this.packetSeq = (this.packetSeq % 65535) + 1);
    try {
      ws.send(encodeSubscribe(id, topics, 0));
    } catch {
      // the close handler will reconnect and resubscribe
    }
  }

  subscribe(topics: string[]): void {
    const added = topics.filter((t) => !this.subscriptions.has(t));
    for (const t of added) this.subscriptions.add(t);
    if (this.status === 'connected' && added.length > 0) this.sendSubscribe(added);
  }

  unsubscribe(topics: string[]): void {
    for (const t of topics) this.subscriptions.delete(t);
  }

  publish(topic: string, payload: string, retain = false): void {
    if (this.status === 'connected' && this.ws && this.ws.readyState === 1) {
      try {
        this.ws.send(encodePublish(topic, payload, retain));
        return;
      } catch {
        // fall through to queueing
      }
    }
    // Only the latest payload per topic matters once we reconnect (snapshots / latest move).
    this.queued.set(topic, { payload, retain });
  }

  close(): void {
    this.closed = true;
    this.connectNonce += 1;
    this.clearConnectTimer();
    this.stopPing();
    if (this.retryTimer) clearTimeout(this.retryTimer);
    this.retryTimer = null;
    const ws = this.ws;
    if (ws && ws.readyState === 1) {
      try {
        ws.send(encodeDisconnect());
      } catch {
        // ignore
      }
    }
    this.teardownSocket();
    this.queued.clear();
    this.setStatus('idle');
  }
}
