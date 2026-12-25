/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

export type HashAlgorithm = 'sha1' | 'sha256';

export type GitObjectType = 'commit' | 'tree' | 'blob' | 'tag';

export interface ReaderPolicy {
  hash: HashAlgorithm;
  /** Offset and ref delta objects. Elastic feeds are delta-free; customer repos later are not. */
  allowDeltas: boolean;
  /** Tree entry modes accepted, as octal strings without leading zeros padding, e.g. `100644`, `40000`. */
  allowedModes: ReadonlySet<string>;
  /** Max inflated size of a single object, in bytes. */
  maxObjectSize: number;
  /** Max number of objects in a single pack. */
  maxObjects: number;
  /** Max depth of a tree path. */
  maxTreeDepth: number;
}

export const STRICT_STATIC_POLICY: ReaderPolicy = Object.freeze({
  hash: 'sha256',
  allowDeltas: false,
  allowedModes: new Set(['100644', '40000']),
  maxObjectSize: 16 * 1024 * 1024,
  maxObjects: 2_000_000,
  maxTreeDepth: 16,
});

/**
 * Policy for packs fetched from a git server: servers delta-compress, so ref deltas are accepted.
 * Offset deltas are never requested from the server, and thin packs are never asked for.
 */
export function createRepoPolicy(hash: HashAlgorithm): ReaderPolicy {
  return Object.freeze({ ...STRICT_STATIC_POLICY, hash, allowDeltas: true });
}

export function hashLength(hash: HashAlgorithm): number {
  return hash === 'sha256' ? 32 : 20;
}
