// Minimal MQTT 3.1.1 packet codec (client side, QoS 0) — enough for the lobby transport:
// CONNECT, CONNACK, SUBSCRIBE, SUBACK, PUBLISH (in/out, with retain flag), PINGREQ/PINGRESP,
// DISCONNECT. Pure functions over byte arrays so they can be unit-tested in Node.

export const MQTT_TYPE = {
  CONNECT: 1,
  CONNACK: 2,
  PUBLISH: 3,
  PUBACK: 4,
  SUBSCRIBE: 8,
  SUBACK: 9,
  UNSUBSCRIBE: 10,
  UNSUBACK: 11,
  PINGREQ: 12,
  PINGRESP: 13,
  DISCONNECT: 14,
} as const;

export interface DecodedPacket {
  type: number;
  flags: number;
  /** PUBLISH: topic name. */
  topic?: string;
  /** PUBLISH: payload bytes. */
  payload?: Uint8Array;
  /** PUBLISH: retain flag. */
  retain?: boolean;
  /** SUBACK: granted QoS per topic (0x80 = failure). */
  granted?: number[];
  /** CONNACK: return code (0 = accepted). */
  returnCode?: number;
  /** SUBACK / UNSUBACK / PUBACK: packet identifier. */
  packetId?: number;
}

const encoder = new TextEncoder();
const decoder = new TextDecoder();

function encodeString(value: string): number[] {
  const bytes = encoder.encode(value);
  return [(bytes.length >> 8) & 0xff, bytes.length & 0xff, ...bytes];
}

function encodeRemainingLength(length: number): number[] {
  const out: number[] = [];
  let x = length;
  do {
    let digit = x % 128;
    x = Math.floor(x / 128);
    if (x > 0) digit |= 0x80;
    out.push(digit);
  } while (x > 0);
  return out;
}

function packet(firstByte: number, body: number[]): Uint8Array {
  return Uint8Array.from([firstByte, ...encodeRemainingLength(body.length), ...body]);
}

export function encodeConnect(clientId: string, keepAliveSeconds = 60): Uint8Array {
  const body = [
    ...encodeString('MQTT'),
    4, // protocol level 3.1.1
    0x02, // clean session
    (keepAliveSeconds >> 8) & 0xff,
    keepAliveSeconds & 0xff,
    ...encodeString(clientId),
  ];
  return packet(0x10, body);
}

export function encodeSubscribe(packetId: number, topics: string[], qos = 0): Uint8Array {
  const body: number[] = [(packetId >> 8) & 0xff, packetId & 0xff];
  for (const topic of topics) body.push(...encodeString(topic), qos);
  return packet(0x82, body);
}

export function encodePublish(topic: string, payload: string | Uint8Array, retain = false): Uint8Array {
  const bytes = typeof payload === 'string' ? encoder.encode(payload) : payload;
  const body = [...encodeString(topic), ...bytes];
  return packet(0x30 | (retain ? 0x01 : 0x00), body);
}

export function encodePingreq(): Uint8Array {
  return Uint8Array.from([0xc0, 0x00]);
}

export function encodeDisconnect(): Uint8Array {
  return Uint8Array.from([0xe0, 0x00]);
}

/** Decodes as many complete packets as `buffer` contains. Returns the packets and the unconsumed tail. */
export function decodePackets(buffer: Uint8Array): { packets: DecodedPacket[]; rest: Uint8Array } {
  const packets: DecodedPacket[] = [];
  let offset = 0;
  while (offset < buffer.length) {
    const first = buffer[offset];
    let multiplier = 1;
    let remaining = 0;
    let index = offset + 1;
    let complete = false;
    for (let i = 0; i < 4 && index < buffer.length; i += 1) {
      const digit = buffer[index];
      index += 1;
      remaining += (digit & 0x7f) * multiplier;
      if ((digit & 0x80) === 0) {
        complete = true;
        break;
      }
      multiplier *= 128;
    }
    if (!complete) break;
    if (index + remaining > buffer.length) break;
    const body = buffer.subarray(index, index + remaining);
    const type = first >> 4;
    const flags = first & 0x0f;
    const decoded: DecodedPacket = { type, flags };
    if (type === MQTT_TYPE.PUBLISH) {
      const topicLen = (body[0] << 8) | body[1];
      decoded.topic = decoder.decode(body.subarray(2, 2 + topicLen));
      decoded.payload = body.subarray(2 + topicLen);
      decoded.retain = (flags & 0x01) !== 0;
    } else if (type === MQTT_TYPE.CONNACK) {
      decoded.returnCode = body[1] ?? 0;
    } else if (type === MQTT_TYPE.SUBACK) {
      decoded.packetId = (body[0] << 8) | body[1];
      decoded.granted = Array.from(body.subarray(2));
    } else if (type === MQTT_TYPE.PUBACK || type === MQTT_TYPE.UNSUBACK) {
      decoded.packetId = (body[0] << 8) | body[1];
    }
    packets.push(decoded);
    offset = index + remaining;
  }
  return { packets, rest: buffer.subarray(offset) };
}

export function decodeText(payload: Uint8Array | undefined): string {
  return payload ? decoder.decode(payload) : '';
}
