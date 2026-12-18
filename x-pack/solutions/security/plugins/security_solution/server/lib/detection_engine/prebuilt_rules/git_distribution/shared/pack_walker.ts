/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { ContentChange } from '../content_source';
import type { PackObject, ReaderPolicy } from '../git_reader';
import { GitReaderError, parseCommit, parseTree } from '../git_reader';
import type { LayoutEntry } from '../static_source/layout';
import { blobToChange, parseLayoutPath } from '../static_source/layout';

export type Expectation =
  | { kind: 'commit'; emit: boolean }
  | { kind: 'tree'; path: string; depth: number; emit: boolean }
  | { kind: 'blob'; path: string; layout: LayoutEntry; emit: boolean }
  | { kind: 'tag' };

export interface ExpectationBook {
  pending: Map<string, Expectation[]>;
  arrived: Set<string>;
  /**
   * Set for content bundles, which carry current versions only: a `history/` path in one points at
   * a blob that is there because `current/` has the same bytes, so it is not a change of its own.
   */
  skipHistory: boolean;
  /**
   * Set when the pack comes from a git server, which orders objects for delta compression and not
   * for walking: an object may arrive before the tree that references it, or after another tree
   * referenced it already. Such objects are held back, and kept once seen, so order stops mattering.
   */
  tolerant?: {
    orphans: Map<string, PackObject>;
    seen: Map<string, PackObject>;
    fresh: string[];
    late: ContentChange[];
  };
}

export function createExpectationBook(
  options: { tolerateOrder?: boolean; skipHistory?: boolean } = {}
): ExpectationBook {
  return {
    pending: new Map(),
    arrived: new Set(),
    skipHistory: options.skipHistory ?? false,
    tolerant: options.tolerateOrder
      ? { orphans: new Map(), seen: new Map(), fresh: [], late: [] }
      : undefined,
  };
}

/** Objects that arrived but no signed tree reached. A complete pack leaves none. */
export function assertNoOrphans(book: ExpectationBook): void {
  const [first] = book.tolerant?.orphans.keys() ?? [];

  if (first) {
    throw new GitReaderError('unexpected_object', `Pack carries unexpected object ${first}`);
  }
}

/**
 * Checks an object of a pack is something the signed commit reaches, registers what it points at,
 * and returns the content changes it carries.
 */
export function visitPackObject(
  object: PackObject,
  book: ExpectationBook,
  policy: ReaderPolicy
): ContentChange[] {
  const { tolerant } = book;
  const expectations = book.pending.get(object.id);

  if (!expectations && !tolerant) {
    throw new GitReaderError('unexpected_object', `Pack carries unexpected object ${object.id}`);
  }

  if (!expectations && tolerant) {
    tolerant.orphans.set(object.id, object);

    return [];
  }

  const changes: ContentChange[] = [];
  const queue: PackObject[] = [object];

  for (let next = queue.pop(); next; next = queue.pop()) {
    const pending = book.pending.get(next.id);

    if (pending) {
      book.pending.delete(next.id);
      book.arrived.add(next.id);
      tolerant?.seen.set(next.id, next);
      changes.push(...visitObject(next, pending, book, policy));

      if (tolerant) {
        changes.push(...tolerant.late.splice(0));

        for (const id of tolerant.fresh.splice(0)) {
          const orphan = tolerant.orphans.get(id);

          if (orphan) {
            tolerant.orphans.delete(id);
            queue.push(orphan);
          }
        }
      }
    }
  }

  return changes;
}

function visitObject(
  object: PackObject,
  expectations: Expectation[],
  expected: ExpectationBook,
  policy: ReaderPolicy
): ContentChange[] {
  const changes: ContentChange[] = [];

  for (const expectation of expectations) {
    const change = visitExpectation(object, expectation, expected, policy);

    if (change) {
      changes.push(change);
    }
  }

  return changes;
}

/** Checks the object is what the signed chain says it is, and registers what it points at. */
function visitExpectation(
  object: PackObject,
  expectation: Expectation,
  expected: ExpectationBook,
  policy: ReaderPolicy
): ContentChange | undefined {
  if (expectation.kind === 'tag' && object.type === 'tag') {
    return undefined;
  }

  if (expectation.kind === 'commit' && object.type === 'commit') {
    const commit = parseCommit(object.body);

    addExpectation(
      expected,
      commit.tree,
      {
        kind: 'tree',
        path: '',
        depth: 0,
        emit: expectation.emit,
      },
      policy
    );
    // Ancestors may be part of a checkpoint. They are accepted, but only the bundle's own
    // commit decides content: older snapshots never emit changes.
    for (const parent of commit.parents) {
      addExpectation(expected, parent, { kind: 'commit', emit: false }, policy);
    }

    return undefined;
  }

  if (expectation.kind === 'tree' && object.type === 'tree') {
    if (expectation.depth >= policy.maxTreeDepth) {
      throw new GitReaderError('policy_violation', `Tree deeper than ${policy.maxTreeDepth}`);
    }

    for (const entry of parseTree(object.body, policy)) {
      const path = expectation.path === '' ? entry.name : `${expectation.path}/${entry.name}`;

      addExpectation(
        expected,
        entry.id,
        entry.isTree
          ? { kind: 'tree', path, depth: expectation.depth + 1, emit: expectation.emit }
          : { kind: 'blob', path, layout: parseLayoutPath(path), emit: expectation.emit },
        policy
      );
    }

    return undefined;
  }

  if (expectation.kind === 'blob' && object.type === 'blob') {
    if (!expectation.emit || (expected.skipHistory && expectation.layout.kind === 'history')) {
      return undefined;
    }

    return blobToChange(expectation.layout, object.body);
  }

  throw new GitReaderError(
    'unexpected_object',
    `Object ${object.id} is a ${object.type}, expected a ${expectation.kind}`
  );
}

/**
 * Registers what an object id is expected to be. Packs list the objects of the newest commit
 * first, so a snapshot that is walked later (an ancestor in a checkpoint) may point at objects that
 * already arrived: fine as long as it does not decide content. An emitting expectation for an
 * object that already passed means changes would be missed, so the pack is rejected, unless the
 * book keeps what it has seen: then the object is visited again for the new expectation.
 */
export function addExpectation(
  book: ExpectationBook,
  id: string,
  expectation: Expectation,
  policy?: ReaderPolicy
): void {
  if (book.arrived.has(id)) {
    if (!('emit' in expectation) || !expectation.emit) {
      return;
    }

    const kept = book.tolerant?.seen.get(id);

    if (!kept || !policy) {
      throw new GitReaderError(
        'unexpected_object',
        `Object ${id} appears in the pack before the tree that references it`
      );
    }

    const change = visitExpectation(kept, expectation, book, policy);

    if (change) {
      book.tolerant?.late.push(change);
    }

    return;
  }

  const existing = book.pending.get(id);

  if (existing) {
    existing.push(expectation);
  } else {
    book.pending.set(id, [expectation]);
    book.tolerant?.fresh.push(id);
  }
}
