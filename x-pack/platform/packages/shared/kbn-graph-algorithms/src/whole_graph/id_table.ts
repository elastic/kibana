/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

/**
 * The node table: entity id ↔ dense id, plus the few attributes the experiments need.
 *
 * Laid out as Rust's (SPEC.md, decision T2): every id stored once, back to back as UTF-8 in one
 * byte array, with where each starts, and an open-addressing index that holds only dense ids and
 * reads its keys from the bytes. All three are typed arrays, outside the V8 heap. The first version
 * kept the ids in a `Map` and an array of strings: 133 bytes per node on the heap against Rust's 69,
 * and no more than 2^24 nodes, the most a `Map` holds.
 */
import type { MemoryRow } from './types';

/** A node's dense id, `0..N-1`, in the order nodes were added. */
export type NodeId = number;

/** "No node": the parent of a walk's start; also an empty slot of the index. */
export const NO_NODE = 0xffffffff;

/** Bytes of id reserved per expected node, as Rust's load reserves them. */
const ID_BYTES_PER_NODE = 56;

const encoder = new TextEncoder();
const decoder = new TextDecoder();

/** murmur3's finalizer, so that both the low bits (the slot) and the high byte (the tag) are mixed. */
function finish(h: number): number {
  h = Math.imul(h ^ (h >>> 16), 0x85ebca6b);
  h = Math.imul(h ^ (h >>> 13), 0xc2b2ae35);
  return (h ^ (h >>> 16)) >>> 0;
}

/** A hash of `bytes[start, end)`: four bytes per step, each step mixed, then finished. */
function hashBytes(bytes: Uint8Array, start: number, end: number): number {
  let h = 0x811c9dc5 ^ (end - start);
  let i = start;
  for (; i + 4 <= end; i += 4) {
    h = Math.imul(
      h ^ (bytes[i] | (bytes[i + 1] << 8) | (bytes[i + 2] << 16) | (bytes[i + 3] << 24)),
      0x5bd1e995
    );
    h ^= h >>> 15;
  }
  for (; i < end; i++) h = Math.imul(h ^ bytes[i], 0x01000193);
  return finish(h);
}

/** The index's slots for `nodes` nodes: a power of two, at most three quarters full. */
function slotsFor(nodes: number): number {
  let slots = 8;
  while (slots * 3 < nodes * 4) slots *= 2;
  return slots;
}

/**
 * Compare two ids in UTF-8 byte order (code point order), as Rust compares them. Plain `<`
 * compares UTF-16 code units, which puts a surrogate pair (U+10000 and up) before U+E000..U+FFFF.
 */
export function compareIds(a: string, b: string): number {
  if (a === b) return 0;
  const n = Math.min(a.length, b.length);
  for (let i = 0; i < n; i++) {
    let x = a.charCodeAt(i);
    let y = b.charCodeAt(i);
    if (x === y) continue;
    if (x >= 0xd800 && y >= 0xd800) {
      // Surrogates go above U+E000..U+FFFF, which move down to make room.
      x = x >= 0xe000 ? x - 0x800 : x + 0x2000;
      y = y >= 0xe000 ? y - 0x800 : y + 0x2000;
    }
    return x - y;
  }
  return a.length - b.length;
}

export class NodeTable {
  #size = 0;
  #bytes: Uint8Array;
  /** Where each id starts in `#bytes`; one entry more closes the last id. */
  #offsets: Uint32Array;
  /** Open addressing with linear probing: a dense id per slot, or `NO_NODE`. */
  #slots: Uint32Array;
  /** The high byte of each slot's hash, so that most probes are refused without reading bytes. */
  #tags: Uint8Array;
  #mask: number;
  #limit: number;
  /** Where an id is encoded to be looked up. */
  #scratch = new Uint8Array(256);
  /** Each node's sub type, as a position in `#subTypes`; grows by doubling past its first size. */
  #subType: Uint8Array;
  #subTypes: string[] = [];
  #crownJewels: NodeId[] = [];

  /**
   * `capacity`: the nodes the load expects, from a count, so the table need not grow.
   * `bytesPerId`: the room each id gets. Ids that take more make the bytes double once, and both
   * copies are held for that moment (SPEC.md, L9).
   */
  constructor(capacity = 1024, bytesPerId = ID_BYTES_PER_NODE) {
    capacity = Math.max(capacity, 1);
    this.#bytes = new Uint8Array(capacity * bytesPerId);
    this.#offsets = new Uint32Array(capacity + 1);
    this.#subType = new Uint8Array(capacity);
    const slots = slotsFor(capacity);
    this.#slots = new Uint32Array(slots).fill(NO_NODE);
    this.#tags = new Uint8Array(slots);
    this.#mask = slots - 1;
    this.#limit = (slots / 4) * 3;
  }

  /** Add a node and return its dense id. An id seen before keeps its id and first attributes. */
  add(id: string, subType: string, crownJewel: boolean): NodeId {
    // Encode straight to the end of the bytes; they count only once the id is known to be new.
    const start = this.#offsets[this.#size];
    if (start + 3 * id.length > this.#bytes.length)
      this.#bytes = grown(this.#bytes, start + 3 * id.length);
    const length = encoder.encodeInto(id, this.#bytes.subarray(start)).written;
    const hash = hashBytes(this.#bytes, start, start + length);
    const found = this.#find(this.#bytes, start, length, hash);
    if (found !== undefined) return found;
    const node = this.#size;
    if (node === NO_NODE - 1) throw new Error('more than 4.29 billion nodes');
    if (start + length > 0xffffffff)
      throw new Error('entity ids pass 4 GiB together (Rust SPEC.md, decision 3)');
    if (node + 1 === this.#offsets.length) this.#offsets = grown(this.#offsets, node + 2);
    if (node === this.#subType.length) this.#subType = grown(this.#subType, node + 1);
    this.#offsets[node + 1] = start + length;
    this.#size = node + 1;
    if (this.#size > this.#limit) this.#rehash(this.#slots.length * 2);
    else this.#place(node, hash);
    this.#subType[node] = this.#subTypeCode(subType);
    if (crownJewel) this.#crownJewels.push(node);
    return node;
  }

  /** The node whose id is `key[start, start + length)`, if any. */
  #find(key: Uint8Array, start: number, length: number, hash: number): NodeId | undefined {
    const slots = this.#slots;
    const tags = this.#tags;
    const offsets = this.#offsets;
    const bytes = this.#bytes;
    const mask = this.#mask;
    const tag = hash >>> 24;
    for (let slot = hash & mask; ; slot = (slot + 1) & mask) {
      const node = slots[slot];
      if (node === NO_NODE) return undefined;
      if (tags[slot] !== tag) continue;
      const at = offsets[node];
      if (offsets[node + 1] - at !== length) continue;
      let i = 0;
      while (i < length && bytes[at + i] === key[start + i]) i++;
      if (i === length) return node;
    }
  }

  #place(node: NodeId, hash: number): void {
    let slot = hash & this.#mask;
    while (this.#slots[slot] !== NO_NODE) slot = (slot + 1) & this.#mask;
    this.#slots[slot] = node;
    this.#tags[slot] = hash >>> 24;
  }

  /** A larger index, every node placed again from its bytes, as Rust's table grows. */
  #rehash(slots: number): void {
    this.#slots = new Uint32Array(slots).fill(NO_NODE);
    this.#tags = new Uint8Array(slots);
    this.#mask = slots - 1;
    this.#limit = (slots / 4) * 3;
    for (let n = 0; n < this.#size; n++)
      this.#place(n, hashBytes(this.#bytes, this.#offsets[n], this.#offsets[n + 1]));
  }

  #subTypeCode(subType: string): number {
    const known = this.#subTypes.indexOf(subType);
    if (known >= 0) return known;
    if (this.#subTypes.length === 256) throw new Error('more than 256 node sub types');
    this.#subTypes.push(subType);
    return this.#subTypes.length - 1;
  }

  /**
   * Give back the room that growing left unused. Call once, when the last node is in. The bytes are
   * copied only when more than an eighth of them is unused, since the copy briefly holds both.
   */
  shrinkToFit(): void {
    const used = this.#offsets[this.#size];
    if (this.#bytes.length - used > this.#bytes.length / 8)
      this.#bytes = this.#bytes.slice(0, used);
    this.#offsets = this.#offsets.slice(0, this.#size + 1);
    this.#subType = this.#subType.slice(0, this.#size);
  }

  public get size(): number {
    return this.#size;
  }

  id(node: NodeId): string {
    return decoder.decode(this.idBytes(node));
  }

  /** A node's id as stored, in UTF-8: a view, not a copy. */
  idBytes(node: NodeId): Uint8Array {
    return this.#bytes.subarray(this.#offsets[node], this.#offsets[node + 1]);
  }

  lookup(id: string): NodeId | undefined {
    // Encoded once by the native encoder, then hashed and compared as bytes, as `add` stored them.
    if (this.#scratch.length < 3 * id.length) this.#scratch = new Uint8Array(3 * id.length);
    const length = encoder.encodeInto(id, this.#scratch).written;
    return this.#find(this.#scratch, 0, length, hashBytes(this.#scratch, 0, length));
  }

  subType(node: NodeId): string {
    return this.#subTypes[this.#subType[node]];
  }

  /** Every node of one sub type, in dense id order. */
  ofSubType(subType: string): NodeId[] {
    const code = this.#subTypes.indexOf(subType);
    const out: NodeId[] = [];
    if (code < 0) return out;
    for (let n = 0; n < this.size; n++) if (this.#subType[n] === code) out.push(n);
    return out;
  }

  /** How many nodes each sub type has, largest first. */
  subTypeCounts(): [string, number][] {
    const counts = new Array<number>(this.#subTypes.length).fill(0);
    for (let n = 0; n < this.size; n++) counts[this.#subType[n]]++;
    const out = this.#subTypes.map((name, i): [string, number] => [name, counts[i]]);
    return out.sort((a, b) => b[1] - a[1] || compareIds(a[0], b[0]));
  }

  crownJewels(): readonly NodeId[] {
    return this.#crownJewels;
  }

  /**
   * Each node's place in entity id order: 0 for the smallest id. Dense ids follow load order;
   * this does not, so ties are broken by it (Rust SPEC.md, decision 18). One sort of the ids,
   * compared byte by byte as Rust compares them.
   */
  ranks(): Uint32Array {
    const bytes = this.#bytes;
    const offsets = this.#offsets;
    const order = new Uint32Array(this.#size);
    for (let n = 0; n < order.length; n++) order[n] = n;
    order.sort((a, b) => {
      let i = offsets[a];
      let j = offsets[b];
      const endA = offsets[a + 1];
      const endB = offsets[b + 1];
      // Four bytes at a time, read big-endian so that the words order as the bytes do.
      for (; i + 4 <= endA && j + 4 <= endB; i += 4, j += 4) {
        const x =
          ((bytes[i] << 24) | (bytes[i + 1] << 16) | (bytes[i + 2] << 8) | bytes[i + 3]) >>> 0;
        const y =
          ((bytes[j] << 24) | (bytes[j + 1] << 16) | (bytes[j + 2] << 8) | bytes[j + 3]) >>> 0;
        if (x !== y) return x < y ? -1 : 1;
      }
      for (; i < endA && j < endB; i++, j++) if (bytes[i] !== bytes[j]) return bytes[i] - bytes[j];
      return endA - i - (endB - j);
    });
    const rank = new Uint32Array(order.length);
    for (let position = 0; position < order.length; position++) rank[order[position]] = position;
    return rank;
  }

  memory(): MemoryRow[] {
    return [
      {
        name: 'nodes.id_bytes',
        bytes: this.#bytes.byteLength,
        ...(this.#offsets[this.#size] < this.#bytes.byteLength
          ? { used: this.#offsets[this.#size] }
          : {}),
      },
      {
        name: 'nodes.id_offsets',
        bytes: this.#offsets.byteLength,
        ...(4 * (this.#size + 1) < this.#offsets.byteLength ? { used: 4 * (this.#size + 1) } : {}),
      },
      { name: 'nodes.index', bytes: this.#slots.byteLength + this.#tags.byteLength },
      { name: 'nodes.sub_type', bytes: this.#subType.byteLength },
    ];
  }
}

/** A copy of `array` with room for at least `need` entries: twice its length, or `need` if more. */
function grown<T extends Uint8Array | Uint32Array>(array: T, need: number): T {
  const out = new (array.constructor as new (n: number) => T)(Math.max(need, array.length * 2));
  out.set(array);
  return out;
}
