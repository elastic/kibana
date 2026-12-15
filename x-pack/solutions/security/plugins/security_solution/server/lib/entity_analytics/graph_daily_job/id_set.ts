/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

// A set of entity ids that holds 16 bytes an id, outside the JavaScript heap, in place of the ids
// themselves: each id is kept as a 64-bit hash. `has` can therefore say yes to an id that was never
// added, when two ids share a hash: for ten million ids asked of a set of a million, about once
// in two million times that all of them are asked. A caller must say what a wrong yes costs it.

const EMPTY = 0;

/** Holds the hash last made: storing a number in it keeps its low 32 bits, unsigned. */
const hash = new Uint32Array(2);

/**
 * Hashes the id's UTF-16 units twice, 32 bits each from a different start and multiplier, into
 * `hash`: 64 bits together. In the manner of FNV, adding each unit where FNV combines it bit by bit.
 */
const hashInto = (id: string): void => {
  let a = 0x811c9dc5;
  let b = 0x01000193;
  for (let i = 0; i < id.length; i++) {
    const unit = id.charCodeAt(i);
    a = Math.imul(a + unit, 0x01000193);
    b = Math.imul(b + unit, 0x85ebca6b) + 0x9e3779b9;
  }
  // 0 marks an empty slot, so no id hashes to it.
  hash[0] = a;
  if (hash[0] === EMPTY) hash[0] = 1;
  hash[1] = b;
};

export class IdSet {
  #high: Uint32Array;
  #low: Uint32Array;
  #size = 0;

  /** Sized for `expected` ids; it grows past that. */
  constructor(expected = 0) {
    const slots = slotsFor(expected);
    this.#high = new Uint32Array(slots);
    this.#low = new Uint32Array(slots);
  }

  public get size(): number {
    return this.#size;
  }

  /** Bytes held outside the heap. */
  public get bytes(): number {
    return this.#high.byteLength + this.#low.byteLength;
  }

  public add(id: string): void {
    if (2 * (this.#size + 1) > this.#high.length) this.#grow();
    hashInto(id);
    if (this.#put(hash[0], hash[1])) this.#size++;
  }

  public has(id: string): boolean {
    hashInto(id);
    const [high, low] = hash;
    const slots = this.#high.length;
    for (let slot = low % slots; this.#high[slot] !== EMPTY; slot = (slot + 1) % slots) {
      if (this.#high[slot] === high && this.#low[slot] === low) return true;
    }
    return false;
  }

  /** True when the hash was not there yet. */
  #put(high: number, low: number): boolean {
    const slots = this.#high.length;
    let slot = low % slots;
    while (this.#high[slot] !== EMPTY) {
      if (this.#high[slot] === high && this.#low[slot] === low) return false;
      slot = (slot + 1) % slots;
    }
    this.#high[slot] = high;
    this.#low[slot] = low;
    return true;
  }

  #grow(): void {
    const [high, low] = [this.#high, this.#low];
    this.#high = new Uint32Array(2 * high.length);
    this.#low = new Uint32Array(2 * low.length);
    for (let slot = 0; slot < high.length; slot++) {
      if (high[slot] !== EMPTY) this.#put(high[slot], low[slot]);
    }
  }
}

/** A power of two of slots that keeps the table at most half full. */
const slotsFor = (ids: number): number => {
  let slots = 16;
  while (slots < 2 * ids) slots *= 2;
  return slots;
};
