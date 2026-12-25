/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { createHash } from 'crypto';
import { inflateSync } from 'zlib';
import { ByteReader } from './byte_reader';
import { GitReaderError } from './errors';
import { computeObjectId } from './object_id';
import type { GitObjectType, ReaderPolicy } from './policy';
import { hashLength } from './policy';

export interface BundleHeader {
  version: 2 | 3;
  objectFormat: 'sha1' | 'sha256';
  /** Object ids the receiver must already have. */
  prerequisites: string[];
  refs: Array<{ id: string; name: string }>;
}

export interface PackObject {
  type: GitObjectType;
  id: string;
  body: Buffer;
}

export interface Bundle {
  header: BundleHeader;
  /**
   * Streams the pack's objects in pack order. Memory use is bounded by the largest object plus one
   * input chunk. The pack checksum is verified once the last object was yielded, so a consumer
   * must treat the sequence as complete only when the iterator finishes without throwing.
   */
  objects(): AsyncGenerator<PackObject, void, undefined>;
}

/** Objects of the current pack by id, kept only when the policy allows deltas. */
type DeltaBases = Map<string, PackObject>;

const MAX_HEADER_LINE = 4096;
const MAX_HEADER_LINES = 100_000;
const PACK_SIGNATURE = Buffer.from('PACK');

const PACK_TYPES: Record<number, GitObjectType | 'ofs_delta' | 'ref_delta'> = {
  1: 'commit',
  2: 'tree',
  3: 'blob',
  4: 'tag',
  6: 'ofs_delta',
  7: 'ref_delta',
};

/**
 * Reads a git bundle (v2 or v3) from a byte stream: parses the header eagerly and exposes the
 * pack as a lazily streamed sequence of verified objects.
 */
export async function readBundle(
  source: AsyncIterable<Uint8Array>,
  policy: ReaderPolicy
): Promise<Bundle> {
  const reader = new ByteReader(source);
  const header = await readBundleHeader(reader, policy);

  return {
    header,
    objects: () => readPack(reader, policy),
  };
}

async function readBundleHeader(reader: ByteReader, policy: ReaderPolicy): Promise<BundleHeader> {
  const signature = await readHeaderLine(reader);
  const versionMatch = signature?.match(/^# v([23]) git bundle$/);

  if (!versionMatch) {
    throw new GitReaderError('malformed_bundle', 'Not a v2/v3 git bundle');
  }

  const version = Number(versionMatch[1]) as 2 | 3;
  const objectIdPattern = new RegExp(`^[0-9a-f]{${hashLength(policy.hash) * 2}}$`);
  const rawLines: string[] = [];
  const header: BundleHeader = { version, objectFormat: 'sha1', prerequisites: [], refs: [] };

  for (let i = 0; i < MAX_HEADER_LINES; i++) {
    const line = await readHeaderLine(reader);

    if (line === undefined) {
      throw new GitReaderError('malformed_bundle', 'Bundle header is not terminated');
    }

    if (line === '') {
      assertObjectFormat(header, policy);
      parseIdLines(rawLines, header, objectIdPattern);

      return header;
    }

    if (!line.startsWith('@')) {
      rawLines.push(line);
    } else if (version === 3 && line.startsWith('@object-format=')) {
      header.objectFormat = line.slice('@object-format='.length) as BundleHeader['objectFormat'];
    }
    // Other capabilities (e.g. @filter) are not understood. Ignoring them is safe, the
    // object-level checks reject anything unexpected.
  }

  throw new GitReaderError('malformed_bundle', 'Bundle header is too long');
}

function parseIdLines(lines: string[], header: BundleHeader, objectIdPattern: RegExp): void {
  for (const line of lines) {
    if (line.startsWith('-')) {
      const id = line.slice(1).split(' ', 1)[0];

      if (!objectIdPattern.test(id)) {
        throw new GitReaderError('malformed_bundle', `Malformed prerequisite: ${line}`);
      }

      header.prerequisites.push(id);
    } else {
      const separator = line.indexOf(' ');
      const id = line.slice(0, separator);

      if (separator < 0 || !objectIdPattern.test(id)) {
        throw new GitReaderError('malformed_bundle', `Malformed ref line: ${line}`);
      }

      header.refs.push({ id, name: line.slice(separator + 1) });
    }
  }
}

function assertObjectFormat(header: BundleHeader, policy: ReaderPolicy): void {
  if (header.objectFormat !== policy.hash) {
    throw new GitReaderError(
      'policy_violation',
      `Bundle object format "${header.objectFormat}" does not match policy "${policy.hash}"`
    );
  }
}

async function readHeaderLine(reader: ByteReader): Promise<string | undefined> {
  try {
    return await reader.readLine(MAX_HEADER_LINE);
  } catch (error) {
    throw new GitReaderError('malformed_bundle', 'Bundle header line is too long');
  }
}

/**
 * Reads a bare pack stream, as sent by a git server. Same guarantees as `Bundle.objects()`. When the
 * policy allows deltas, every object stays in memory until the pack ends because ref deltas may
 * point at any earlier object.
 */
export function readPackStream(
  source: AsyncIterable<Uint8Array>,
  policy: ReaderPolicy
): AsyncGenerator<PackObject, void, undefined> {
  return readPack(new ByteReader(source), policy);
}

async function* readPack(
  reader: ByteReader,
  policy: ReaderPolicy
): AsyncGenerator<PackObject, void, undefined> {
  const checksum = createHash(policy.hash);

  reader.setConsumeListener((bytes) => checksum.update(bytes));

  const preamble = await reader.read(12);

  if (!preamble || !preamble.subarray(0, 4).equals(PACK_SIGNATURE)) {
    throw new GitReaderError('malformed_pack', 'Missing PACK signature');
  }

  if (preamble.readUInt32BE(4) !== 2) {
    throw new GitReaderError('malformed_pack', 'Only pack version 2 is supported');
  }

  const objectCount = preamble.readUInt32BE(8);

  if (objectCount > policy.maxObjects) {
    throw new GitReaderError(
      'policy_violation',
      `Pack has ${objectCount} objects, the limit is ${policy.maxObjects}`
    );
  }

  const bases: DeltaBases | undefined = policy.allowDeltas ? new Map() : undefined;

  for (let i = 0; i < objectCount; i++) {
    const object = await readPackObject(reader, policy, bases);

    bases?.set(object.id, object);

    yield object;
  }

  const expected = checksum.digest();

  reader.setConsumeListener(undefined);

  const trailer = await reader.read(hashLength(policy.hash));

  if (!trailer || !trailer.equals(expected)) {
    throw new GitReaderError('checksum_mismatch', 'Pack checksum does not match');
  }

  if (!(await reader.atEnd())) {
    throw new GitReaderError('malformed_pack', 'Unexpected data after the pack trailer');
  }
}

async function readPackObject(
  reader: ByteReader,
  policy: ReaderPolicy,
  bases: DeltaBases | undefined
): Promise<PackObject> {
  const first = await reader.readByte();

  if (first === undefined) {
    throw new GitReaderError('malformed_pack', 'Pack ended before the declared object count');
  }

  // First byte: continuation flag (bit 7), type (bits 4-6), low 4 bits of the size.
  const typeCode = Math.floor(first / 16) % 8;
  const type = PACK_TYPES[typeCode];
  let size = first % 16;
  let multiplier = 16;
  let current = first;

  // Size is a little-endian varint. Plain arithmetic keeps it exact above 2^31.
  while (current >= 0x80) {
    const next = await reader.readByte();

    if (next === undefined) {
      throw new GitReaderError('malformed_pack', 'Truncated object header');
    }

    size += (next % 0x80) * multiplier;
    multiplier *= 128;
    current = next;

    if (size > policy.maxObjectSize) {
      break;
    }
  }

  if (type === undefined) {
    throw new GitReaderError('unsupported_object_type', `Unknown pack object type ${typeCode}`);
  }

  if (type === 'ofs_delta' || (type === 'ref_delta' && !bases)) {
    throw new GitReaderError(
      'unsupported_object_type',
      policy.allowDeltas
        ? `Delta objects (${type}) are not implemented`
        : `Delta objects (${type}) are not allowed by the reader policy`
    );
  }

  if (size > policy.maxObjectSize) {
    throw new GitReaderError(
      'policy_violation',
      `Object of ${size} bytes exceeds the limit of ${policy.maxObjectSize}`
    );
  }

  if (type === 'ref_delta' && bases) {
    const baseId = await reader.read(hashLength(policy.hash));

    if (!baseId) {
      throw new GitReaderError('malformed_pack', 'Truncated ref delta header');
    }

    const base = bases.get(baseId.toString('hex'));

    if (!base) {
      throw new GitReaderError(
        'malformed_pack',
        `Ref delta base ${baseId.toString('hex')} is not an earlier object of the pack`
      );
    }

    const body = applyDelta(base.body, await inflateObject(reader, size), policy.maxObjectSize);

    return { type: base.type, id: computeObjectId(policy.hash, base.type, body), body };
  }

  const body = await inflateObject(reader, size);

  return {
    type: type as GitObjectType,
    id: computeObjectId(policy.hash, type as GitObjectType, body),
    body,
  };
}

function hasBit(value: number, bit: number): boolean {
  return Math.floor(value / 2 ** bit) % 2 === 1;
}

function applyDelta(base: Buffer, delta: Buffer, maxObjectSize: number): Buffer {
  let offset = 0;

  const readVarint = (): number => {
    let value = 0;
    let multiplier = 1;
    let byte: number;

    do {
      if (offset >= delta.length) {
        throw new GitReaderError('malformed_pack', 'Truncated delta header');
      }

      byte = delta[offset++];
      value += (byte % 0x80) * multiplier;
      multiplier *= 128;
    } while (byte >= 0x80);

    return value;
  };

  const sourceSize = readVarint();
  const targetSize = readVarint();

  if (sourceSize !== base.length) {
    throw new GitReaderError('malformed_pack', 'Delta does not match the size of its base');
  }

  if (targetSize > maxObjectSize) {
    throw new GitReaderError(
      'policy_violation',
      `Object of ${targetSize} bytes exceeds the limit of ${maxObjectSize}`
    );
  }

  const target = Buffer.alloc(targetSize);
  let written = 0;

  while (offset < delta.length) {
    const opcode = delta[offset++];

    if (hasBit(opcode, 7)) {
      let copyOffset = 0;
      let copySize = 0;

      for (let i = 0; i < 4; i++) {
        if (hasBit(opcode, i)) {
          copyOffset += delta[offset++] * 2 ** (8 * i);
        }
      }

      for (let i = 0; i < 3; i++) {
        if (hasBit(opcode, 4 + i)) {
          copySize += delta[offset++] * 2 ** (8 * i);
        }
      }

      copySize = copySize === 0 ? 0x10000 : copySize;

      if (copyOffset + copySize > base.length || written + copySize > targetSize) {
        throw new GitReaderError('malformed_pack', 'Delta copy is out of bounds');
      }

      base.copy(target, written, copyOffset, copyOffset + copySize);
      written += copySize;
    } else if (opcode !== 0) {
      if (offset + opcode > delta.length || written + opcode > targetSize) {
        throw new GitReaderError('malformed_pack', 'Delta insert is out of bounds');
      }

      delta.copy(target, written, offset, offset + opcode);
      offset += opcode;
      written += opcode;
    } else {
      throw new GitReaderError('malformed_pack', 'Reserved delta opcode');
    }
  }

  if (written !== targetSize) {
    throw new GitReaderError('malformed_pack', 'Delta does not produce its declared size');
  }

  return target;
}

/**
 * Pack entries do not record their compressed length. Buffer enough input to cover the worst case
 * deflate expansion, inflate synchronously and use the engine's consumed byte count to find where
 * the next entry starts.
 */
async function inflateObject(reader: ByteReader, size: number): Promise<Buffer> {
  await reader.fill(deflateBound(size));

  const input = reader.buffered;

  if (input.length === 0) {
    throw new GitReaderError('malformed_pack', 'Pack ended inside an object');
  }

  let result: { buffer: Buffer; engine: { bytesWritten: number } };

  try {
    result = inflateSync(input, {
      info: true,
      maxOutputLength: Math.max(size, 1),
    }) as unknown as typeof result;
  } catch (error) {
    throw new GitReaderError('malformed_pack', `Cannot inflate object: ${error.message}`);
  }

  if (result.buffer.length !== size) {
    throw new GitReaderError(
      'malformed_pack',
      `Object declares ${size} bytes but inflates to ${result.buffer.length}`
    );
  }

  reader.consume(result.engine.bytesWritten);

  return result.buffer;
}

function deflateBound(size: number): number {
  return (
    size + Math.floor(size / 4096) + Math.floor(size / 16384) + Math.floor(size / 33554432) + 64
  );
}
