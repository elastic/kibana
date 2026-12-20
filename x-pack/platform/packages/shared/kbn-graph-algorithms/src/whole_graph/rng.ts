/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

/**
 * SplitMix64, as `coprocessor/rust/src/rng.rs`, so every implementation picks the same start
 * nodes from the same seed (Rust SPEC.md, decision 12). BigInt: only sampling uses it, never a
 * hot loop.
 */
const MASK = (1n << 64n) - 1n;

export class SplitMix64 {
  #state: bigint;

  constructor(seed: number | bigint) {
    this.#state = BigInt(seed) & MASK;
  }

  nextU64(): bigint {
    this.#state = (this.#state + 0x9e3779b97f4a7c15n) & MASK;
    let z = this.#state;
    z = ((z ^ (z >> 30n)) * 0xbf58476d1ce4e5b9n) & MASK;
    z = ((z ^ (z >> 27n)) * 0x94d049bb133111ebn) & MASK;
    return z ^ (z >> 31n);
  }

  /** A number in `0..n`, as `nextU64() % n`. */
  below(n: number): number {
    return Number(this.nextU64() % BigInt(n));
  }

  /** `k` distinct numbers from `0..n` by a partial Fisher–Yates shuffle, as the Rust version. */
  sample(k: number, n: number): number[] {
    const slots = Array.from({ length: n }, (_, i) => i);
    const take = Math.min(k, n);
    for (let i = 0; i < take; i++) {
      const j = i + this.below(n - i);
      [slots[i], slots[j]] = [slots[j], slots[i]];
    }
    return slots.slice(0, take);
  }
}
