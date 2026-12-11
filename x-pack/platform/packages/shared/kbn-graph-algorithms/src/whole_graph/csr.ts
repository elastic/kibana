/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

/**
 * Neighbors as flat typed arrays (compressed sparse row). A node's neighbors are
 * `targets[offsets[n] .. offsets[n + 1]]`; `kinds` runs parallel to `targets`. 10 bytes per edge
 * over both directions, as in Rust, and outside the V8 heap.
 */
import type { MemoryRow } from './types';
import type { NodeId } from './id_table';

export class Csr {
  readonly offsets: Uint32Array;
  readonly targets: Uint32Array;
  readonly kinds: Uint8Array;

  /** `offsets` has one entry per node plus one; `targets` and `kinds` one per edge. */
  constructor(offsets: Uint32Array, targets: Uint32Array, kinds: Uint8Array) {
    if (offsets.length === 0) throw new Error('offsets need one entry past the last node');
    if (offsets[offsets.length - 1] !== targets.length)
      throw new Error('the last offset closes the last edge');
    if (targets.length !== kinds.length) throw new Error('one kind per edge');
    this.offsets = offsets;
    this.targets = targets;
    this.kinds = kinds;
  }

  public get nodeCount(): number {
    return this.offsets.length - 1;
  }

  public get edgeCount(): number {
    return this.targets.length;
  }

  /** A view, not a copy. Hot loops read `offsets` and `targets` directly instead. */
  neighbors(node: NodeId): Uint32Array {
    return this.targets.subarray(this.offsets[node], this.offsets[node + 1]);
  }

  degree(node: NodeId): number {
    return this.offsets[node + 1] - this.offsets[node];
  }

  /**
   * A copy without one edge from `node` to `to` of `kind`: the first one listed. Null when
   * `node` has no such edge.
   */
  without(node: NodeId, to: NodeId, kind: number): Csr | null {
    let at = this.offsets[node];
    const end = this.offsets[node + 1];
    while (at < end && (this.targets[at] !== to || this.kinds[at] !== kind)) at++;
    if (at === end) return null;
    const offsets = this.offsets.slice();
    for (let n = node + 1; n < offsets.length; n++) offsets[n]--;
    const targets = new Uint32Array(this.targets.length - 1);
    targets.set(this.targets.subarray(0, at));
    targets.set(this.targets.subarray(at + 1), at);
    const kinds = new Uint8Array(this.kinds.length - 1);
    kinds.set(this.kinds.subarray(0, at));
    kinds.set(this.kinds.subarray(at + 1), at);
    return new Csr(offsets, targets, kinds);
  }

  /** How many edges each kind has; position `k` counts kind byte `k`. */
  kindCounts(kinds: number): number[] {
    const counts = new Array<number>(kinds).fill(0);
    for (let i = 0; i < this.kinds.length; i++) counts[this.kinds[i]]++;
    return counts;
  }

  memory(prefix: string): MemoryRow[] {
    return [
      { name: `${prefix}.offsets`, bytes: this.offsets.byteLength },
      { name: `${prefix}.targets`, bytes: this.targets.byteLength },
      { name: `${prefix}.kinds`, bytes: this.kinds.byteLength },
    ];
  }
}
