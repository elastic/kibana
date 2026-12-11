/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

/**
 * Weakly connected components: groups of nodes joined by links, whichever way they point. A port of
 * `coprocessor/rust/src/algo/components.rs`: one pass over the forward array with union-find, each
 * component named by its lowest node and numbered from 0 in that order. 4 bytes per node while it
 * runs, and 4 per node for the labels it leaves. The Kibana loop's components (`src/loop/components.ts`)
 * and the daily job's shared passes use the same `find`, so the two number components alike.
 */
import type { Csr } from './csr';
import { NO_BUDGET, runToEnd } from './event_loop_budget';
import type { EventLoopBudget, Steps } from './event_loop_budget';

/** The lowest node of `x`'s component so far, halving the chain behind it as it goes. */
export function find(parent: Uint32Array, x: number): number {
  while (parent[x] !== x) {
    parent[x] = parent[parent[x]];
    x = parent[x];
  }
  return x;
}

export interface Components {
  /** Each node's component, numbered from 0 in order of the component's lowest node. */
  label: Uint32Array;
  /** How many components. */
  count: number;
  /** The union-find array the pass held, freed when it returns: 4 bytes per node. */
  parentBytes: number;
}

/** The weakly connected components of the graph whose forward array is `fwd`. */
export function weakComponents(fwd: Csr): Components {
  return runToEnd(weakComponentsSteps(fwd, NO_BUDGET));
}

/** `weakComponents`, pausing once `budget` is spent. */
export function* weakComponentsSteps(fwd: Csr, budget: EventLoopBudget): Steps<Components> {
  const n = fwd.nodeCount;
  const { offsets, targets } = fwd;
  // Each node points toward the lowest node of its component; that node points to itself.
  const parent = new Uint32Array(n);
  for (let node = 0; node < n; node++) parent[node] = node;
  for (let node = 0; node < n; node++) {
    if (budget.spent()) yield;
    for (let e = offsets[node]; e < offsets[node + 1]; e++) {
      const [a, b] = [find(parent, node), find(parent, targets[e])];
      if (a < b) parent[b] = a;
      else if (b < a) parent[a] = b;
    }
  }
  // A component's lowest node comes first in node order, so it names the component.
  const label = new Uint32Array(n);
  let count = 0;
  for (let node = 0; node < n; node++) {
    if (budget.spent()) yield;
    const lowest = find(parent, node);
    label[node] = lowest === node ? count++ : label[lowest];
  }
  return { label, count, parentBytes: parent.byteLength };
}

/** How many components, the largest, and those of one node (nodes with no link at all). */
export function componentSizes(label: Uint32Array): {
  components: number;
  largest: number;
  single: number;
} {
  const sizes = new Uint32Array(label.length);
  for (const l of label) sizes[l]++;
  const out = { components: 0, largest: 0, single: 0 };
  for (const size of sizes) {
    if (size === 0) continue;
    out.components++;
    if (size > out.largest) out.largest = size;
    if (size === 1) out.single++;
  }
  return out;
}
