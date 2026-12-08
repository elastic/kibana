/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import type { Liquid } from 'liquidjs';

/**
 * Sync digest filters shared by the editor preview and the server.
 * Word math is arithmetic so the implementation can live in shared code.
 */

const MOD32 = 4294967296;
const MASK64 = 18446744073709551616n;

type DigestAlgorithm = 'md5' | 'sha1' | 'sha256' | 'sha512';

const u32 = (value: number): number => {
  const wrapped = value % MOD32;
  return wrapped < 0 ? wrapped + MOD32 : wrapped;
};

const u64 = (value: bigint): bigint => {
  const wrapped = value % MASK64;
  return wrapped < 0n ? wrapped + MASK64 : wrapped;
};

const buildNibbleTable = (combine: (left: number, right: number) => boolean): Uint8Array => {
  const table = new Uint8Array(256);
  for (let left = 0; left < 16; left++) {
    for (let right = 0; right < 16; right++) {
      let result = 0;
      let bit = 1;
      let leftBits = left;
      let rightBits = right;
      for (let index = 0; index < 4; index++) {
        if (combine(leftBits % 2, rightBits % 2)) {
          result += bit;
        }
        leftBits = Math.floor(leftBits / 2);
        rightBits = Math.floor(rightBits / 2);
        bit *= 2;
      }
      table[left * 16 + right] = result;
    }
  }
  return table;
};

const NIBBLE_AND = buildNibbleTable((left, right) => left === 1 && right === 1);
const NIBBLE_OR = buildNibbleTable((left, right) => left === 1 || right === 1);
const NIBBLE_XOR = buildNibbleTable((left, right) => left !== right);

const applyNibbles32 = (table: Uint8Array, left: number, right: number): number => {
  let leftBits = u32(left);
  let rightBits = u32(right);
  let result = 0;
  let place = 1;
  for (let index = 0; index < 8; index++) {
    result += table[(leftBits % 16) * 16 + (rightBits % 16)] * place;
    leftBits = Math.floor(leftBits / 16);
    rightBits = Math.floor(rightBits / 16);
    place *= 16;
  }
  return result;
};

const applyNibbles64 = (table: Uint8Array, left: bigint, right: bigint): bigint => {
  let leftBits = u64(left);
  let rightBits = u64(right);
  let result = 0n;
  let place = 1n;
  for (let index = 0; index < 16; index++) {
    const nibble = table[Number(leftBits % 16n) * 16 + Number(rightBits % 16n)];
    result += BigInt(nibble) * place;
    leftBits /= 16n;
    rightBits /= 16n;
    place *= 16n;
  }
  return result;
};

const and32 = (left: number, right: number): number => applyNibbles32(NIBBLE_AND, left, right);
const or32 = (left: number, right: number): number => applyNibbles32(NIBBLE_OR, left, right);
const xor32 = (left: number, right: number): number => applyNibbles32(NIBBLE_XOR, left, right);
const not32 = (value: number): number => MOD32 - 1 - u32(value);

const shl32 = (value: number, bits: number): number => {
  if (bits <= 0) {
    return u32(value);
  }
  if (bits >= 32) {
    return 0;
  }
  return Number((BigInt(u32(value)) * 2n ** BigInt(bits)) % BigInt(MOD32));
};

const shr32 = (value: number, bits: number): number => {
  if (bits <= 0) {
    return u32(value);
  }
  if (bits >= 32) {
    return 0;
  }
  return Number(BigInt(u32(value)) / 2n ** BigInt(bits));
};

const rotl32 = (value: number, bits: number): number =>
  or32(shl32(value, bits), shr32(value, 32 - bits));
const rotr32 = (value: number, bits: number): number =>
  or32(shr32(value, bits), shl32(value, 32 - bits));

const add32 = (...parts: number[]): number => {
  let sum = 0;
  for (const part of parts) {
    sum += u32(part);
  }
  return u32(sum);
};

const and64 = (left: bigint, right: bigint): bigint => applyNibbles64(NIBBLE_AND, left, right);
const or64 = (left: bigint, right: bigint): bigint => applyNibbles64(NIBBLE_OR, left, right);
const xor64 = (left: bigint, right: bigint): bigint => applyNibbles64(NIBBLE_XOR, left, right);
const not64 = (value: bigint): bigint => MASK64 - 1n - u64(value);

const shl64 = (value: bigint, bits: number): bigint => {
  if (bits <= 0) {
    return u64(value);
  }
  if (bits >= 64) {
    return 0n;
  }
  return u64(u64(value) * 2n ** BigInt(bits));
};

const shr64 = (value: bigint, bits: number): bigint => {
  if (bits <= 0) {
    return u64(value);
  }
  if (bits >= 64) {
    return 0n;
  }
  return u64(value) / 2n ** BigInt(bits);
};

const rotr64 = (value: bigint, bits: number): bigint =>
  or64(shr64(value, bits), shl64(value, 64 - bits));

const add64 = (...parts: bigint[]): bigint => {
  let sum = 0n;
  for (const part of parts) {
    sum += u64(part);
  }
  return u64(sum);
};

const pad64 = (message: Uint8Array, littleEndian: boolean): Uint8Array => {
  const bitLength = message.length * 8;
  const remainder = (message.length + 1) % 64;
  const paddingLength = remainder <= 56 ? 56 - remainder : 56 + 64 - remainder;
  const total = message.length + 1 + paddingLength + 8;
  const padded = new Uint8Array(total);
  padded.set(message);
  padded[message.length] = 0x80;
  const view = new DataView(padded.buffer);
  const low = bitLength % MOD32;
  const high = Math.floor(bitLength / MOD32);
  if (littleEndian) {
    view.setUint32(total - 8, low, true);
    view.setUint32(total - 4, high, true);
  } else {
    view.setUint32(total - 8, high, false);
    view.setUint32(total - 4, low, false);
  }
  return padded;
};

const MD5_SHIFTS = [
  7, 12, 17, 22, 7, 12, 17, 22, 7, 12, 17, 22, 7, 12, 17, 22, 5, 9, 14, 20, 5, 9, 14, 20, 5, 9, 14,
  20, 5, 9, 14, 20, 4, 11, 16, 23, 4, 11, 16, 23, 4, 11, 16, 23, 4, 11, 16, 23, 6, 10, 15, 21, 6,
  10, 15, 21, 6, 10, 15, 21, 6, 10, 15, 21,
];

const MD5_CONSTANTS = Array.from({ length: 64 }, (_, index) =>
  Math.floor(Math.abs(Math.sin(index + 1)) * MOD32)
);

const md5 = (message: Uint8Array): Uint8Array => {
  const padded = pad64(message, true);
  const view = new DataView(padded.buffer);
  let a0 = 0x67452301;
  let b0 = 0xefcdab89;
  let c0 = 0x98badcfe;
  let d0 = 0x10325476;
  const words = new Array<number>(16);

  for (let offset = 0; offset < padded.length; offset += 64) {
    for (let index = 0; index < 16; index++) {
      words[index] = view.getUint32(offset + index * 4, true);
    }
    let a = a0;
    let b = b0;
    let c = c0;
    let d = d0;
    for (let index = 0; index < 64; index++) {
      let mixed: number;
      let source: number;
      if (index < 16) {
        mixed = or32(and32(b, c), and32(not32(b), d));
        source = index;
      } else if (index < 32) {
        mixed = or32(and32(d, b), and32(not32(d), c));
        source = (5 * index + 1) % 16;
      } else if (index < 48) {
        mixed = xor32(xor32(b, c), d);
        source = (3 * index + 5) % 16;
      } else {
        mixed = xor32(c, or32(b, not32(d)));
        source = (7 * index) % 16;
      }
      const next = add32(
        b,
        rotl32(add32(a, mixed, MD5_CONSTANTS[index], words[source]), MD5_SHIFTS[index])
      );
      a = d;
      d = c;
      c = b;
      b = next;
    }
    a0 = add32(a0, a);
    b0 = add32(b0, b);
    c0 = add32(c0, c);
    d0 = add32(d0, d);
  }

  const digest = new Uint8Array(16);
  const digestView = new DataView(digest.buffer);
  [a0, b0, c0, d0].forEach((word, index) => digestView.setUint32(index * 4, word, true));
  return digest;
};

const sha1 = (message: Uint8Array): Uint8Array => {
  const padded = pad64(message, false);
  const view = new DataView(padded.buffer);
  let h0 = 0x67452301;
  let h1 = 0xefcdab89;
  let h2 = 0x98badcfe;
  let h3 = 0x10325476;
  let h4 = 0xc3d2e1f0;
  const words = new Array<number>(80);

  for (let offset = 0; offset < padded.length; offset += 64) {
    for (let index = 0; index < 16; index++) {
      words[index] = view.getUint32(offset + index * 4, false);
    }
    for (let index = 16; index < 80; index++) {
      words[index] = rotl32(
        xor32(
          xor32(xor32(words[index - 3], words[index - 8]), words[index - 14]),
          words[index - 16]
        ),
        1
      );
    }
    let a = h0;
    let b = h1;
    let c = h2;
    let d = h3;
    let e = h4;
    for (let index = 0; index < 80; index++) {
      let mixed: number;
      let constant: number;
      if (index < 20) {
        mixed = or32(and32(b, c), and32(not32(b), d));
        constant = 0x5a827999;
      } else if (index < 40) {
        mixed = xor32(xor32(b, c), d);
        constant = 0x6ed9eba1;
      } else if (index < 60) {
        mixed = or32(or32(and32(b, c), and32(b, d)), and32(c, d));
        constant = 0x8f1bbcdc;
      } else {
        mixed = xor32(xor32(b, c), d);
        constant = 0xca62c1d6;
      }
      const temp = add32(rotl32(a, 5), mixed, e, constant, words[index]);
      e = d;
      d = c;
      c = rotl32(b, 30);
      b = a;
      a = temp;
    }
    h0 = add32(h0, a);
    h1 = add32(h1, b);
    h2 = add32(h2, c);
    h3 = add32(h3, d);
    h4 = add32(h4, e);
  }

  const digest = new Uint8Array(20);
  const digestView = new DataView(digest.buffer);
  [h0, h1, h2, h3, h4].forEach((word, index) => digestView.setUint32(index * 4, word, false));
  return digest;
};

const SHA256_CONSTANTS = [
  0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5,
  0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174,
  0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
  0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967,
  0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85,
  0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
  0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3,
  0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2,
];

const sha256 = (message: Uint8Array): Uint8Array => {
  const padded = pad64(message, false);
  const view = new DataView(padded.buffer);
  let h0 = 0x6a09e667;
  let h1 = 0xbb67ae85;
  let h2 = 0x3c6ef372;
  let h3 = 0xa54ff53a;
  let h4 = 0x510e527f;
  let h5 = 0x9b05688c;
  let h6 = 0x1f83d9ab;
  let h7 = 0x5be0cd19;
  const words = new Array<number>(64);

  for (let offset = 0; offset < padded.length; offset += 64) {
    for (let index = 0; index < 16; index++) {
      words[index] = view.getUint32(offset + index * 4, false);
    }
    for (let index = 16; index < 64; index++) {
      const sigma0 = xor32(
        xor32(rotr32(words[index - 15], 7), rotr32(words[index - 15], 18)),
        shr32(words[index - 15], 3)
      );
      const sigma1 = xor32(
        xor32(rotr32(words[index - 2], 17), rotr32(words[index - 2], 19)),
        shr32(words[index - 2], 10)
      );
      words[index] = add32(words[index - 16], sigma0, words[index - 7], sigma1);
    }
    let a = h0;
    let b = h1;
    let c = h2;
    let d = h3;
    let e = h4;
    let f = h5;
    let g = h6;
    let h = h7;
    for (let index = 0; index < 64; index++) {
      const sigma1 = xor32(xor32(rotr32(e, 6), rotr32(e, 11)), rotr32(e, 25));
      const choice = xor32(and32(e, f), and32(not32(e), g));
      const temp1 = add32(h, sigma1, choice, SHA256_CONSTANTS[index], words[index]);
      const sigma0 = xor32(xor32(rotr32(a, 2), rotr32(a, 13)), rotr32(a, 22));
      const majority = xor32(xor32(and32(a, b), and32(a, c)), and32(b, c));
      const temp2 = add32(sigma0, majority);
      h = g;
      g = f;
      f = e;
      e = add32(d, temp1);
      d = c;
      c = b;
      b = a;
      a = add32(temp1, temp2);
    }
    h0 = add32(h0, a);
    h1 = add32(h1, b);
    h2 = add32(h2, c);
    h3 = add32(h3, d);
    h4 = add32(h4, e);
    h5 = add32(h5, f);
    h6 = add32(h6, g);
    h7 = add32(h7, h);
  }

  const digest = new Uint8Array(32);
  const digestView = new DataView(digest.buffer);
  [h0, h1, h2, h3, h4, h5, h6, h7].forEach((word, index) =>
    digestView.setUint32(index * 4, word, false)
  );
  return digest;
};

const SHA512_CONSTANTS = [
  0x428a2f98d728ae22n,
  0x7137449123ef65cdn,
  0xb5c0fbcfec4d3b2fn,
  0xe9b5dba58189dbbcn,
  0x3956c25bf348b538n,
  0x59f111f1b605d019n,
  0x923f82a4af194f9bn,
  0xab1c5ed5da6d8118n,
  0xd807aa98a3030242n,
  0x12835b0145706fben,
  0x243185be4ee4b28cn,
  0x550c7dc3d5ffb4e2n,
  0x72be5d74f27b896fn,
  0x80deb1fe3b1696b1n,
  0x9bdc06a725c71235n,
  0xc19bf174cf692694n,
  0xe49b69c19ef14ad2n,
  0xefbe4786384f25e3n,
  0x0fc19dc68b8cd5b5n,
  0x240ca1cc77ac9c65n,
  0x2de92c6f592b0275n,
  0x4a7484aa6ea6e483n,
  0x5cb0a9dcbd41fbd4n,
  0x76f988da831153b5n,
  0x983e5152ee66dfabn,
  0xa831c66d2db43210n,
  0xb00327c898fb213fn,
  0xbf597fc7beef0ee4n,
  0xc6e00bf33da88fc2n,
  0xd5a79147930aa725n,
  0x06ca6351e003826fn,
  0x142929670a0e6e70n,
  0x27b70a8546d22ffcn,
  0x2e1b21385c26c926n,
  0x4d2c6dfc5ac42aedn,
  0x53380d139d95b3dfn,
  0x650a73548baf63den,
  0x766a0abb3c77b2a8n,
  0x81c2c92e47edaee6n,
  0x92722c851482353bn,
  0xa2bfe8a14cf10364n,
  0xa81a664bbc423001n,
  0xc24b8b70d0f89791n,
  0xc76c51a30654be30n,
  0xd192e819d6ef5218n,
  0xd69906245565a910n,
  0xf40e35855771202an,
  0x106aa07032bbd1b8n,
  0x19a4c116b8d2d0c8n,
  0x1e376c085141ab53n,
  0x2748774cdf8eeb99n,
  0x34b0bcb5e19b48a8n,
  0x391c0cb3c5c95a63n,
  0x4ed8aa4ae3418acbn,
  0x5b9cca4f7763e373n,
  0x682e6ff3d6b2b8a3n,
  0x748f82ee5defb2fcn,
  0x78a5636f43172f60n,
  0x84c87814a1f0ab72n,
  0x8cc702081a6439ecn,
  0x90befffa23631e28n,
  0xa4506cebde82bde9n,
  0xbef9a3f7b2c67915n,
  0xc67178f2e372532bn,
  0xca273eceea26619cn,
  0xd186b8c721c0c207n,
  0xeada7dd6cde0eb1en,
  0xf57d4f7fee6ed178n,
  0x06f067aa72176fban,
  0x0a637dc5a2c898a6n,
  0x113f9804bef90daen,
  0x1b710b35131c471bn,
  0x28db77f523047d84n,
  0x32caab7b40c72493n,
  0x3c9ebe0a15c9bebcn,
  0x431d67c49c100d4cn,
  0x4cc5d4becb3e42b6n,
  0x597f299cfc657e2an,
  0x5fcb6fab3ad6faecn,
  0x6c44198c4a475817n,
];

const sha512 = (message: Uint8Array): Uint8Array => {
  const bitLength = BigInt(message.length) * 8n;
  const remainder = (message.length + 1) % 128;
  const paddingLength = remainder <= 112 ? 112 - remainder : 112 + 128 - remainder;
  const total = message.length + 1 + paddingLength + 16;
  const padded = new Uint8Array(total);
  padded.set(message);
  padded[message.length] = 0x80;
  const view = new DataView(padded.buffer);
  view.setBigUint64(total - 16, bitLength / MASK64, false);
  view.setBigUint64(total - 8, bitLength % MASK64, false);

  const state = [
    0x6a09e667f3bcc908n,
    0xbb67ae8584caa73bn,
    0x3c6ef372fe94f82bn,
    0xa54ff53a5f1d36f1n,
    0x510e527fade682d1n,
    0x9b05688c2b3e6c1fn,
    0x1f83d9abfb41bd6bn,
    0x5be0cd19137e2179n,
  ];
  const words = new Array<bigint>(80);

  for (let offset = 0; offset < padded.length; offset += 128) {
    for (let index = 0; index < 16; index++) {
      words[index] = view.getBigUint64(offset + index * 8, false);
    }
    for (let index = 16; index < 80; index++) {
      const sigma0 = xor64(
        xor64(rotr64(words[index - 15], 1), rotr64(words[index - 15], 8)),
        shr64(words[index - 15], 7)
      );
      const sigma1 = xor64(
        xor64(rotr64(words[index - 2], 19), rotr64(words[index - 2], 61)),
        shr64(words[index - 2], 6)
      );
      words[index] = add64(words[index - 16], sigma0, words[index - 7], sigma1);
    }
    let a = state[0];
    let b = state[1];
    let c = state[2];
    let d = state[3];
    let e = state[4];
    let f = state[5];
    let g = state[6];
    let h = state[7];
    for (let index = 0; index < 80; index++) {
      const sigma1 = xor64(xor64(rotr64(e, 14), rotr64(e, 18)), rotr64(e, 41));
      const choice = xor64(and64(e, f), and64(not64(e), g));
      const temp1 = add64(h, sigma1, choice, SHA512_CONSTANTS[index], words[index]);
      const sigma0 = xor64(xor64(rotr64(a, 28), rotr64(a, 34)), rotr64(a, 39));
      const majority = xor64(xor64(and64(a, b), and64(a, c)), and64(b, c));
      const temp2 = add64(sigma0, majority);
      h = g;
      g = f;
      f = e;
      e = add64(d, temp1);
      d = c;
      c = b;
      b = a;
      a = add64(temp1, temp2);
    }
    state[0] = add64(state[0], a);
    state[1] = add64(state[1], b);
    state[2] = add64(state[2], c);
    state[3] = add64(state[3], d);
    state[4] = add64(state[4], e);
    state[5] = add64(state[5], f);
    state[6] = add64(state[6], g);
    state[7] = add64(state[7], h);
  }

  const digest = new Uint8Array(64);
  const digestView = new DataView(digest.buffer);
  state.forEach((word, index) => digestView.setBigUint64(index * 8, word, false));
  return digest;
};

const HASHES: Record<DigestAlgorithm, (message: Uint8Array) => Uint8Array> = {
  md5,
  sha1,
  sha256,
  sha512,
};

const BLOCK_SIZES: Record<DigestAlgorithm, number> = {
  md5: 64,
  sha1: 64,
  sha256: 64,
  sha512: 128,
};

const hmac = (
  hash: (message: Uint8Array) => Uint8Array,
  blockSize: number,
  key: Uint8Array,
  message: Uint8Array
): Uint8Array => {
  let normalizedKey = key.length > blockSize ? hash(key) : key;
  if (normalizedKey.length < blockSize) {
    const paddedKey = new Uint8Array(blockSize);
    paddedKey.set(normalizedKey);
    normalizedKey = paddedKey;
  }
  const outerKey = new Uint8Array(blockSize);
  const innerKey = new Uint8Array(blockSize);
  for (let index = 0; index < blockSize; index++) {
    outerKey[index] = xor32(normalizedKey[index], 0x5c);
    innerKey[index] = xor32(normalizedKey[index], 0x36);
  }
  const inner = new Uint8Array(blockSize + message.length);
  inner.set(innerKey);
  inner.set(message, blockSize);
  const innerDigest = hash(inner);
  const outer = new Uint8Array(blockSize + innerDigest.length);
  outer.set(outerKey);
  outer.set(innerDigest, blockSize);
  return hash(outer);
};

const HEX = '0123456789abcdef';

const asText = (value: unknown): string => {
  if (typeof value === 'string') {
    return value;
  }
  if (value == null) {
    return '';
  }
  if (Array.isArray(value)) {
    return value.map((item) => asText(item)).join('');
  }
  return String(value);
};

const utf8 = (value: string): Uint8Array => new TextEncoder().encode(value);

const toHex = (bytes: Uint8Array): string => {
  let encoded = '';
  for (const byte of bytes) {
    encoded += HEX[Math.floor(byte / 16)] + HEX[byte % 16];
  }
  return encoded;
};

const toBase64 = (bytes: Uint8Array): string => {
  if (typeof Buffer !== 'undefined') {
    return Buffer.from(bytes).toString('base64');
  }
  let binary = '';
  for (const byte of bytes) {
    binary += String.fromCharCode(byte);
  }
  return btoa(binary);
};

const encodeDigest = (bytes: Uint8Array, encoding: unknown): string => {
  if (encoding == null || encoding === 'hex') {
    return toHex(bytes);
  }
  if (encoding === 'base64') {
    return toBase64(bytes);
  }
  throw new Error(`Unsupported digest encoding: ${String(encoding)}`);
};

/** Registers hash and HMAC filters. Omitting the encoding keeps the hex digest. */
export const registerDigestFilters = (engine: Liquid): void => {
  const algorithms: DigestAlgorithm[] = ['md5', 'sha1', 'sha256', 'sha512'];
  for (const algorithm of algorithms) {
    const hash = HASHES[algorithm];
    engine.registerFilter(algorithm, function (value: unknown, encoding?: unknown): string {
      const text = asText(value);
      this.context.memoryLimit.use(text.length);
      return encodeDigest(hash(utf8(text)), encoding);
    });
    engine.registerFilter(
      `hmac_${algorithm}`,
      function (value: unknown, key: unknown, encoding?: unknown): string {
        const text = asText(value);
        const keyText = asText(key);
        this.context.memoryLimit.use(text.length + keyText.length);
        return encodeDigest(
          hmac(hash, BLOCK_SIZES[algorithm], utf8(keyText), utf8(text)),
          encoding
        );
      }
    );
  }
};
