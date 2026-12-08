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
 * HS256 JWT filters shared by the editor preview and the server.
 * The signature math stays in this file so both sides match.
 */

const MOD32 = 4294967296;

const u32 = (value: number): number => {
  const wrapped = value % MOD32;
  return wrapped < 0 ? wrapped + MOD32 : wrapped;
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

const rotr32 = (value: number, bits: number): number =>
  or32(shr32(value, bits), shl32(value, 32 - bits));

const add32 = (...parts: number[]): number => {
  let sum = 0;
  for (const part of parts) {
    sum += u32(part);
  }
  return u32(sum);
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

const hmacSha256 = (key: Uint8Array, message: Uint8Array): Uint8Array => {
  const blockSize = 64;
  let normalizedKey = key.length > blockSize ? sha256(key) : key;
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
  const innerDigest = sha256(inner);
  const outer = new Uint8Array(blockSize + innerDigest.length);
  outer.set(outerKey);
  outer.set(innerDigest, blockSize);
  return sha256(outer);
};

const utf8 = (value: string): Uint8Array => new TextEncoder().encode(value);

const encodeBase64Url = (bytes: Uint8Array): string => {
  const standard =
    typeof Buffer !== 'undefined'
      ? Buffer.from(bytes).toString('base64')
      : btoa(Array.from(bytes, (byte) => String.fromCharCode(byte)).join(''));
  return standard.replaceAll('+', '-').replaceAll('/', '_').replace(/=+$/g, '');
};

const decodeBase64Url = (value: string): Uint8Array => {
  if (!/^[A-Za-z0-9_-]*$/.test(value)) {
    throw new Error('Invalid JWT');
  }
  const padded = value + '='.repeat((4 - (value.length % 4)) % 4);
  const standard = padded.replaceAll('-', '+').replaceAll('_', '/');
  if (typeof Buffer !== 'undefined') {
    return new Uint8Array(Buffer.from(standard, 'base64'));
  }
  const binary = atob(standard);
  return Uint8Array.from(binary, (character) => character.charCodeAt(0));
};

const sameBytes = (left: Uint8Array, right: Uint8Array): boolean => {
  const length = Math.max(left.length, right.length);
  let difference = left.length === right.length ? 0 : 1;
  for (let index = 0; index < length; index++) {
    difference = or32(difference, xor32(left[index] ?? 0, right[index] ?? 0));
  }
  return difference === 0;
};

const signJwt = (payload: unknown, secret: string): string => {
  const header = encodeBase64Url(utf8(JSON.stringify({ alg: 'HS256', typ: 'JWT' })));
  const body = encodeBase64Url(utf8(JSON.stringify(payload)));
  const signature = encodeBase64Url(hmacSha256(utf8(secret), utf8(`${header}.${body}`)));
  return `${header}.${body}.${signature}`;
};

const verifyJwt = (token: string, secret: string): unknown => {
  const parts = token.split('.');
  if (parts.length !== 3 || parts.some((part) => part.length === 0)) {
    throw new Error('Invalid JWT');
  }
  let header: { alg?: unknown };
  try {
    header = JSON.parse(new TextDecoder().decode(decodeBase64Url(parts[0]))) as { alg?: unknown };
  } catch {
    throw new Error('Invalid JWT');
  }
  if (header.alg !== 'HS256') {
    throw new Error('JWT algorithm must be HS256');
  }
  const expected = hmacSha256(utf8(secret), utf8(`${parts[0]}.${parts[1]}`));
  let actual: Uint8Array;
  try {
    actual = decodeBase64Url(parts[2]);
  } catch {
    throw new Error('Invalid JWT');
  }
  if (!sameBytes(expected, actual)) {
    throw new Error('Invalid JWT signature');
  }
  try {
    return JSON.parse(new TextDecoder().decode(decodeBase64Url(parts[1]))) as unknown;
  } catch {
    throw new Error('Invalid JWT');
  }
};

/** Registers HS256 jwt_sign and jwt_verify. Failures name the problem and never include the secret. */
export const registerJwtFilters = (engine: Liquid): void => {
  engine.registerFilter('jwt_sign', function (value: unknown, secret: unknown): string {
    if (value == null) {
      throw new Error('JWT payload is required');
    }
    if (secret == null) {
      throw new Error('JWT secret is required');
    }
    const secretText = String(secret);
    this.context.memoryLimit.use(secretText.length);
    return signJwt(value, secretText);
  });

  engine.registerFilter('jwt_verify', function (value: unknown, secret: unknown): unknown {
    if (typeof value !== 'string' || value.length === 0) {
      throw new Error('JWT is required');
    }
    if (secret == null) {
      throw new Error('JWT secret is required');
    }
    const secretText = String(secret);
    this.context.memoryLimit.use(value.length + secretText.length);
    return verifyJwt(value, secretText);
  });
};
