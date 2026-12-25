// Host-side relay link: keeps a connection to EVERY public broker at once.
//
// Two peers must meet on the same broker, and a peer only knows which broker answered for it first
// (broker latency and failover differ between clients). The host therefore listens and publishes on
// all brokers in parallel, so whichever broker a guest reaches, the host is there too.
// Guests stay on a single broker and never receive duplicates; the host ignores its own events
// (they carry its own id) and ignores its own room echoes.
import { DEFAULT_BROKERS, MqttClient, type BrokerStatus, type MqttLink } from './mqttClient.ts';

export interface MultiBrokerOptions {
  urls?: string[];
  onMessage: (topic: string, payload: string, retain: boolean) => void;
  onStatus?: (status: BrokerStatus) => void;
}

function aggregate(statuses: BrokerStatus[]): BrokerStatus {
  if (statuses.includes('connected')) return 'connected';
  if (statuses.includes('connecting')) return 'connecting';
  if (statuses.includes('reconnecting')) return 'reconnecting';
  if (statuses.length > 0 && statuses.every((s) => s === 'idle')) return 'idle';
  return 'offline';
}

export class MultiBrokerClient implements MqttLink {
  private readonly clients: MqttClient[];
  private readonly statuses: BrokerStatus[];
  private readonly onStatus: (status: BrokerStatus) => void;
  private last: BrokerStatus = 'idle';

  constructor(opts: MultiBrokerOptions) {
    const urls = opts.urls && opts.urls.length > 0 ? opts.urls : DEFAULT_BROKERS;
    this.onStatus = opts.onStatus ?? (() => undefined);
    this.statuses = urls.map(() => 'idle' as BrokerStatus);
    this.clients = urls.map(
      (url, index) =>
        new MqttClient({
          url,
          onMessage: opts.onMessage,
          onStatus: (status) => {
            this.statuses[index] = status;
            this.emit();
          },
        }),
    );
  }

  private emit(): void {
    const next = aggregate(this.statuses);
    if (next === this.last) return;
    this.last = next;
    this.onStatus(next);
  }

  get currentStatus(): BrokerStatus {
    return aggregate(this.statuses);
  }

  /** A connected broker if there is one, otherwise the first candidate. */
  get brokerUrl(): string {
    const i = this.statuses.indexOf('connected');
    return this.clients[i >= 0 ? i : 0].brokerUrl;
  }

  start(): void {
    for (const client of this.clients) client.start();
  }

  subscribe(topics: string[]): void {
    for (const client of this.clients) client.subscribe(topics);
  }

  unsubscribe(topics: string[]): void {
    for (const client of this.clients) client.unsubscribe(topics);
  }

  publish(topic: string, payload: string, retain = false): void {
    for (const client of this.clients) client.publish(topic, payload, retain);
  }

  close(): void {
    for (const client of this.clients) client.close();
  }
}
