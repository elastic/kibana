/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { ByteReader } from '../git_reader/byte_reader';
import { GitReaderError } from '../git_reader';

export const FLUSH = Symbol('flush');
export const DELIM = Symbol('delim');

export type Packet = Buffer | typeof FLUSH | typeof DELIM;
export type OutgoingPacket = string | typeof FLUSH | typeof DELIM;

const MAX_PACKET = 65520;

/** Encodes pkt-lines. `FLUSH` and `DELIM` are the special packets `0000` and `0001`. */
export function encodePackets(packets: OutgoingPacket[]): Buffer {
  return Buffer.concat(
    packets.map((packet) => {
      if (packet === FLUSH) {
        return Buffer.from('0000');
      }

      if (packet === DELIM) {
        return Buffer.from('0001');
      }

      const payload = Buffer.from(packet);

      return Buffer.concat([
        Buffer.from((payload.length + 4).toString(16).padStart(4, '0')),
        payload,
      ]);
    })
  );
}

/** Reads one pkt-line. Returns `undefined` at a clean end of the stream. */
export async function readPacket(reader: ByteReader): Promise<Packet | undefined> {
  const prefix = await reader.read(4);

  if (!prefix) {
    return undefined;
  }

  const text = prefix.toString('ascii');

  if (!/^[0-9a-f]{4}$/.test(text)) {
    throw new GitReaderError('malformed_object', `Malformed pkt-line length "${text}"`);
  }

  const length = parseInt(text, 16);

  if (length === 0) {
    return FLUSH;
  }

  if (length === 1) {
    return DELIM;
  }

  if (length < 4 || length > MAX_PACKET) {
    throw new GitReaderError('malformed_object', `Invalid pkt-line length ${length}`);
  }

  const payload = await reader.read(length - 4);

  if (!payload) {
    throw new GitReaderError('malformed_object', 'Truncated pkt-line');
  }

  return Buffer.from(payload);
}

/** Reads text packets up to the next flush. */
export async function readTextUntilFlush(reader: ByteReader): Promise<string[]> {
  const lines: string[] = [];

  for (;;) {
    const packet = await readPacket(reader);

    if (packet === undefined || packet === FLUSH) {
      return lines;
    }

    if (packet === DELIM) {
      throw new GitReaderError('malformed_object', 'Unexpected delimiter packet');
    }

    lines.push(packet.toString('utf8').replace(/\n$/, ''));
  }
}

/**
 * Yields the pack bytes of a protocol v2 `fetch` response: skips every section before `packfile`
 * and demultiplexes the sideband. Progress is dropped, errors are thrown.
 */
export async function* readPackfileSection(
  reader: ByteReader
): AsyncGenerator<Uint8Array, void, undefined> {
  for (;;) {
    const packet = await readPacket(reader);

    if (packet === undefined) {
      throw new GitReaderError('malformed_pack', 'Response ended before the packfile section');
    }

    if (packet === FLUSH) {
      throw new GitReaderError('malformed_pack', 'Response has no packfile section');
    }

    if (packet !== DELIM && packet.toString('utf8').trim() === 'packfile') {
      break;
    }
  }

  for (;;) {
    const packet = await readPacket(reader);

    if (packet === undefined || packet === FLUSH) {
      return;
    }

    if (packet === DELIM || packet.length === 0) {
      throw new GitReaderError('malformed_pack', 'Unexpected packet in the packfile section');
    }

    const channel = packet[0];

    if (channel === 1) {
      yield packet.subarray(1);
    } else if (channel === 3) {
      throw new Error(`Git server error: ${packet.toString('utf8', 1).trim()}`);
    } else if (channel !== 2) {
      throw new GitReaderError('malformed_pack', `Unknown sideband channel ${channel}`);
    }
  }
}
