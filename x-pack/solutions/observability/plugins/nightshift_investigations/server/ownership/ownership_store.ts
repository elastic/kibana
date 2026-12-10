/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { isResponseError } from '@kbn/es-errors';
import type { NightshiftOwnershipAttributes } from '../saved_objects/ownership_saved_object';

/** One space's teams and ownerless services, plus OCC tokens when the store supports them. */
export interface OwnershipStoredDoc {
  attributes: NightshiftOwnershipAttributes;
  /** Elasticsearch `_seq_no` (with `primaryTerm`). Absent on first write. */
  seqNo?: number;
  /** Elasticsearch `_primary_term` (with `seqNo`). Absent on first write. */
  primaryTerm?: number;
}

/**
 * Persistence for ownership records. One document per Kibana space. Path A stores only in
 * Elasticsearch (`.kibana-nightshift-ownership`); tests use an in-memory store.
 */
export interface OwnershipStore {
  read(spaceId: string): Promise<OwnershipStoredDoc | undefined>;
  /**
   * Writes `attributes` for `spaceId`. Pass `seqNo` + `primaryTerm` from the read that produced
   * them so a concurrent write fails with a conflict the client can retry. Omit both on create.
   */
  write(
    spaceId: string,
    attributes: NightshiftOwnershipAttributes,
    occ?: { seqNo: number; primaryTerm: number }
  ): Promise<void>;
  /** Removes the space's document. Missing is success. */
  delete(spaceId: string): Promise<void>;
}

/** True when a write lost a race with another writer (HTTP 409). */
export const isOwnershipConflictError = (error: unknown): boolean =>
  isResponseError(error) && error.statusCode === 409;

/** In-memory store for unit tests: one document per space. */
export const createMemoryOwnershipStore = (): OwnershipStore & {
  /** Current attributes for `spaceId`, or undefined. */
  peek: (spaceId?: string) => NightshiftOwnershipAttributes | undefined;
  /** Seed attributes without going through write. */
  seed: (attributes: NightshiftOwnershipAttributes, spaceId?: string) => void;
  /** Force the next `delete` to throw. */
  failNextDelete: (error: Error) => void;
  /** Spy-friendly counters. */
  calls: { read: number; write: number; delete: number };
} => {
  const docs = new Map<string, { attributes: NightshiftOwnershipAttributes; seq: number }>();
  let nextDeleteError: Error | undefined;
  const calls = { read: 0, write: 0, delete: 0 };
  const key = (spaceId: string) => spaceId || 'default';

  return {
    calls,
    peek: (spaceId = 'default') => {
      const found = docs.get(key(spaceId));
      return found ? structuredClone(found.attributes) : undefined;
    },
    seed: (attributes, spaceId = 'default') => {
      const id = key(spaceId);
      const prev = docs.get(id);
      docs.set(id, {
        attributes: structuredClone(attributes),
        seq: (prev?.seq ?? 0) + 1,
      });
    },
    failNextDelete: (error) => {
      nextDeleteError = error;
    },
    read: async (spaceId) => {
      calls.read += 1;
      const found = docs.get(key(spaceId));
      if (!found) {
        return undefined;
      }
      return {
        attributes: structuredClone(found.attributes),
        seqNo: found.seq,
        primaryTerm: 1,
      };
    },
    write: async (spaceId, attributes) => {
      calls.write += 1;
      const id = key(spaceId);
      const found = docs.get(id);
      docs.set(id, {
        attributes: structuredClone(attributes),
        seq: (found?.seq ?? 0) + 1,
      });
    },
    delete: async (spaceId) => {
      calls.delete += 1;
      if (nextDeleteError) {
        const error = nextDeleteError;
        nextDeleteError = undefined;
        throw error;
      }
      docs.delete(key(spaceId));
    },
  };
};
