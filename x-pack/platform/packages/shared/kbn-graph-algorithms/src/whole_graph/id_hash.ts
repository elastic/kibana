/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

/**
 * BLAKE2b with an 8-byte digest (RFC 7693), unkeyed: the loop study's fingerprint of an entity
 * id (Rust SPEC.md, decision 23). Node's `crypto` has BLAKE2b only at 64 bytes, and the digest
 * length is a parameter of the hash, not a truncation, so it is written out here.
 *
 * 64-bit words are pairs of 32-bit halves, low first, as in the well-known `blakejs`.
 */

const IV = new Uint32Array([
  0xf3bcc908, 0x6a09e667, 0x84caa73b, 0xbb67ae85, 0xfe94f82b, 0x3c6ef372, 0x5f1d36f1, 0xa54ff53a,
  0xade682d1, 0x510e527f, 0x2b3e6c1f, 0x9b05688c, 0xfb41bd6b, 0x1f83d9ab, 0x137e2179, 0x5be0cd19,
]);

// The message schedule of RFC 7693, rounds 10 and 11 repeating 0 and 1; doubled into pair offsets.
const SIGMA = Uint8Array.from(
  [
    [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15],
    [14, 10, 4, 8, 9, 15, 13, 6, 1, 12, 0, 2, 11, 7, 5, 3],
    [11, 8, 12, 0, 5, 2, 15, 13, 10, 14, 3, 6, 7, 1, 9, 4],
    [7, 9, 3, 1, 13, 12, 11, 14, 2, 6, 5, 10, 4, 0, 15, 8],
    [9, 0, 5, 7, 2, 4, 10, 15, 14, 1, 11, 12, 6, 8, 3, 13],
    [2, 12, 6, 10, 0, 11, 8, 3, 4, 13, 7, 5, 15, 14, 1, 9],
    [12, 5, 1, 15, 14, 13, 4, 10, 0, 7, 6, 3, 9, 2, 8, 11],
    [13, 11, 7, 14, 12, 1, 3, 9, 5, 0, 15, 4, 8, 6, 2, 10],
    [6, 15, 14, 9, 11, 3, 0, 8, 12, 2, 13, 7, 1, 4, 10, 5],
    [10, 2, 8, 4, 7, 6, 1, 5, 15, 11, 9, 14, 3, 12, 13, 0],
    [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15],
    [14, 10, 4, 8, 9, 15, 13, 6, 1, 12, 0, 2, 11, 7, 5, 3],
  ].flat(),
  (x) => 2 * x
);

const OUT_BYTES = 8;
const h = new Uint32Array(16);
const v = new Uint32Array(32);
const m = new Uint32Array(32);
const block = new Uint8Array(128);
const blockWords = new Uint32Array(block.buffer);
const encoder = new TextEncoder();
let bytes = new Uint8Array(1024);

/** v[a] += v[b], over pairs. */
function add(a: number, b: number): void {
  const lo = v[a] + v[b];
  v[a + 1] = v[a + 1] + v[b + 1] + (lo >= 0x100000000 ? 1 : 0);
  v[a] = lo;
}

/** v[a] += (lo, hi). */
function addConst(a: number, lo: number, hi: number): void {
  const sum = v[a] + lo;
  v[a + 1] = v[a + 1] + hi + (sum >= 0x100000000 ? 1 : 0);
  v[a] = sum;
}

function mix(a: number, b: number, c: number, d: number, ix: number, iy: number): void {
  add(a, b);
  addConst(a, m[ix], m[ix + 1]);
  let lo = v[d] ^ v[a];
  let hi = v[d + 1] ^ v[a + 1];
  v[d] = hi; // rotate right 32
  v[d + 1] = lo;
  add(c, d);
  lo = v[b] ^ v[c];
  hi = v[b + 1] ^ v[c + 1];
  v[b] = (lo >>> 24) ^ (hi << 8); // rotate right 24
  v[b + 1] = (hi >>> 24) ^ (lo << 8);
  add(a, b);
  addConst(a, m[iy], m[iy + 1]);
  lo = v[d] ^ v[a];
  hi = v[d + 1] ^ v[a + 1];
  v[d] = (lo >>> 16) ^ (hi << 16); // rotate right 16
  v[d + 1] = (hi >>> 16) ^ (lo << 16);
  add(c, d);
  lo = v[b] ^ v[c];
  hi = v[b + 1] ^ v[c + 1];
  v[b] = (hi >>> 31) ^ (lo << 1); // rotate right 63
  v[b + 1] = (lo >>> 31) ^ (hi << 1);
}

/** Mix one 128-byte block into `h`; `counted` is the bytes hashed so far, this block included. */
function compress(counted: number, last: boolean): void {
  for (let i = 0; i < 16; i++) {
    v[i] = h[i];
    v[i + 16] = IV[i];
  }
  v[24] ^= counted;
  v[25] ^= Math.floor(counted / 0x100000000);
  if (last) {
    v[28] = ~v[28];
    v[29] = ~v[29];
  }
  m.set(blockWords); // little-endian words: every platform Node runs on here is little-endian
  for (let r = 0; r < 12; r++) {
    const s = r * 16;
    mix(0, 8, 16, 24, SIGMA[s], SIGMA[s + 1]);
    mix(2, 10, 18, 26, SIGMA[s + 2], SIGMA[s + 3]);
    mix(4, 12, 20, 28, SIGMA[s + 4], SIGMA[s + 5]);
    mix(6, 14, 22, 30, SIGMA[s + 6], SIGMA[s + 7]);
    mix(0, 10, 20, 30, SIGMA[s + 8], SIGMA[s + 9]);
    mix(2, 12, 22, 24, SIGMA[s + 10], SIGMA[s + 11]);
    mix(4, 14, 16, 26, SIGMA[s + 12], SIGMA[s + 13]);
    mix(6, 8, 18, 28, SIGMA[s + 14], SIGMA[s + 15]);
  }
  for (let i = 0; i < 16; i++) h[i] = h[i] ^ v[i] ^ v[i + 16];
}

const swap32 = (x: number) =>
  (((x & 0xff) << 24) | ((x & 0xff00) << 8) | ((x >>> 8) & 0xff00) | (x >>> 24)) >>> 0;

/** An id's 8-byte BLAKE2b read as a big-endian 64-bit number, as `[high 32 bits, low 32 bits]`. */
export function idHash(id: string): [number, number] {
  if (bytes.length < 3 * id.length) bytes = new Uint8Array(3 * id.length);
  return idHashBytes(bytes.subarray(0, encoder.encodeInto(id, bytes).written));
}

/** `idHash` of an id already in UTF-8, as the node table stores it. */
export function idHashBytes(id: Uint8Array): [number, number] {
  const length = id.length;
  h.set(IV);
  h[0] ^= 0x01010000 ^ OUT_BYTES;
  let at = 0;
  // Every full block but the last is compressed as it fills; the last one gets the final flag.
  while (length - at > 128) {
    block.set(id.subarray(at, at + 128));
    at += 128;
    compress(at, false);
  }
  block.fill(0);
  block.set(id.subarray(at, length));
  compress(length, true);
  // The digest's first 8 bytes are h[0] and h[1], little-endian; read big-endian.
  return [swap32(h[0]), swap32(h[1])];
}

/** The sum of 64-bit id hashes modulo 2^64: the loop's digest of a set of ids. */
export class Digest {
  hi = 0;
  lo = 0;

  add(hi: number, lo: number): void {
    const low = this.lo + lo;
    this.lo = low >>> 0;
    this.hi = (this.hi + hi + (low >= 0x100000000 ? 1 : 0)) >>> 0;
  }

  hex(): string {
    return this.hi.toString(16).padStart(8, '0') + this.lo.toString(16).padStart(8, '0');
  }
}
