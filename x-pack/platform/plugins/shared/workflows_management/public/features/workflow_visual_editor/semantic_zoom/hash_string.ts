/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

const MODULUS = 0x100000000;

/**
 * Two 32-bit multiplicative hashes joined, in base 36. It names a cache entry or a cluster, so
 * 64 bits keep an accidental clash rare across thousands of entries; it is not a security hash.
 */
export const hashString = (text: string): string => {
  let first = 5381;
  let second = 52711;
  for (const char of text) {
    const code = char.codePointAt(0) ?? 0;
    first = (first * 33 + code) % MODULUS;
    second = (second * 131 + code) % MODULUS;
  }
  return `${first.toString(36)}${second.toString(36)}`;
};
