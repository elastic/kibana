/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { TransferStats } from './shared/transfer_stats';

/**
 * A source of prebuilt rule content. The sync engine only talks to this contract: it never sees
 * trees, packs, URLs or signatures.
 */
export interface ContentSource {
  /** Newest revision the source vouches for. Trust policy is already applied. */
  head(): Promise<Revision>;

  /** Changes to take a store at `from` to `to`. `from` is undefined on first sync. */
  diff(from: Revision | undefined, to: Revision): AsyncIterable<ContentChange>;

  /** Requests made and bytes received by this source instance so far. */
  stats(): TransferStats;
}

export interface Revision {
  /** Opaque to the sync engine: a commit id for git sources. */
  id: string;
  /** Monotonic per channel. Used for rollback checks and logging. */
  seq: number;
  /** Where else the feed is served, as far as this revision's source learned. */
  links?: FeedLinks;
}

/**
 * The two forms of a feed point to each other. `bundlesUrl` comes from the signed tag, `repoUrl`
 * from the unsigned `head` file next to the bundles: a hint that must be allowlisted.
 */
export interface FeedLinks {
  /** Base URL of the static feed, without the channel. */
  bundlesUrl?: string;
  repoUrl?: string;
}

export type ContentChange =
  | {
      type: 'upsert';
      ruleId: string;
      version: number;
      /** `false` marks a version that only entered `history/`. */
      current: boolean;
      body: Record<string, unknown>;
    }
  | { type: 'revoke'; ruleId: string; version: number };
