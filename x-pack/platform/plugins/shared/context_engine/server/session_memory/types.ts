/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

interface StoredRevisionBase {
  '@timestamp': string;
  id: string;
  space: string;
  session_id: string;
  user_id: string;
  ai_index_id: readonly string[];
}

/** A revision written by remember. */
export interface StoredMemoryRevision extends StoredRevisionBase {
  content: string;
  attributes?: Readonly<Record<string, string>>;
  /** When the memory happened, if that is not when it was saved. */
  occurred_at?: string;
  deleted_at?: never;
}

/** A revision written by forget. A memory is forgotten when its latest revision is a tombstone. */
export interface StoredTombstone extends StoredRevisionBase {
  deleted_at: string;
  content?: never;
}

/** One revision of a memory. */
export type StoredSessionMemory = StoredMemoryRevision | StoredTombstone;

export interface SessionMemoryScope {
  space: string;
  userId: string;
}

export interface SessionMemory {
  id: string;
  sessionId: string;
  userId: string;
  aiIndexIds: readonly string[];
  content: string;
  attributes: Readonly<Record<string, string>>;
  /** When the memory happened, if it was saved with that. Else `revisedAt` is the best time. */
  occurredAt?: string;
  revisedAt: string;
}

export interface RememberInput {
  /** Revises the memory with this id. The revision replaces it in full, and the id is not checked. */
  id?: string;
  sessionId: string;
  content: string;
  aiIndexIds?: readonly string[];
  attributes?: Readonly<Record<string, string>>;
  /** When the memory happened, if that is not when it is saved, as an ISO 8601 date and time. */
  occurredAt?: string;
}

/** What forget did to one memory. `failed` means Elasticsearch rejected its tombstone. */
export type ForgetResult =
  | { id: string; outcome: 'forgotten' | 'already_forgotten' | 'not_found' }
  | { id: string; outcome: 'failed'; error: string };

export interface ReadSessionMemoriesInput {
  space: string;
  /** Only memories that list this AI index in `aiIndexIds`. */
  aiIndexId: string;
  /** ISO date: reads the revisions written after it. */
  since: string;
  /** The id of the last memory read at `since`: continues after it. */
  after?: string;
  /** The most revisions one read looks at. */
  size: number;
}

export interface ReadSessionMemoriesByIdsInput {
  space: string;
  /** Only memories that list this AI index in `aiIndexIds`. */
  aiIndexId: string;
  ids: readonly string[];
}

export interface ReadSessionMemoriesResult {
  /** The latest revision of each memory that was revised in the window, skipping forgotten ones. */
  memories: SessionMemory[];
  /** Where the read stopped, set only when it looked at `size` revisions: more may follow. */
  next?: { revisedAt: string; id: string };
}

export interface ReadForgottenSessionMemoriesInput {
  space: string;
  /** Only memories whose tombstone lists this AI index. */
  aiIndexId: string;
  /** ISO date: reads the tombstones written after it. */
  since: string;
  /** The id of the last memory read at `since`: continues after it. */
  after?: string;
  /** The most memories one read looks at. */
  size: number;
}

export interface ReadForgottenSessionMemoriesResult {
  /** The memories forgotten in the window, oldest first. */
  forgotten: Array<{ id: string; forgottenAt: string }>;
  /** Where the read stopped, set only when it looked at `size` memories: more may follow. */
  next?: { forgottenAt: string; id: string };
}

export interface ReadLatestSessionMemoriesInput {
  space: string;
  ids: readonly string[];
}

export interface ListSessionMemoriesInput {
  /** Only memories of this session. */
  readonly sessionId?: string;
  /** The most memories one call returns. */
  readonly size: number;
}

export interface SearchSessionMemoriesInput {
  readonly query: string;
  /** When omitted or empty, searches across all sessions in scope. */
  readonly sessionIds?: readonly string[];
  readonly size: number;
}

/**
 * Nothing refreshes the stream, so `get` and `forget` see a write only after the next refresh. A
 * read right after `remember` or `forget` can still miss that write.
 */
export interface SessionMemoryService {
  /** Writes a new memory, or a revision of `input.id`, and returns the memory's id. */
  remember(scope: SessionMemoryScope, input: RememberInput): Promise<{ id: string }>;
  /** Returns the latest revision, or undefined when the memory is missing, forgotten, or out of scope. */
  get(scope: SessionMemoryScope, id: string): Promise<SessionMemory | undefined>;
  /**
   * Tombstones each memory, keeping its revisions until retention removes them, and returns one
   * result per unique id in request order. Throws for more than `MAX_SESSION_MEMORY_FORGET_IDS`
   * unique ids.
   */
  forget(scope: SessionMemoryScope, ids: readonly string[]): Promise<ForgetResult[]>;
  /**
   * Returns the live memories in scope that best match the query, in hybrid rank order, at most
   * `input.size`. Throws for more than `MAX_RECALL_SESSION_IDS` unique session ids.
   */
  search(scope: SessionMemoryScope, input: SearchSessionMemoriesInput): Promise<SessionMemory[]>;
  /**
   * Returns the live memories in scope, most recently revised first, at most `input.size`. Each is
   * its latest revision: a memory revised into another session is left out of the old session's list.
   * A result shorter than `input.size` is complete, however many forgotten or moved memories are
   * newer than the ones returned.
   */
  list(scope: SessionMemoryScope, input: ListSessionMemoriesInput): Promise<SessionMemory[]>;
  /**
   * Whether any revision in scope lists the AI index. A forgotten memory still counts, and so does
   * a memory whose latest revision no longer lists the AI index.
   */
  hasAny(scope: SessionMemoryScope, aiIndexId: string): Promise<boolean>;
  /**
   * Reads what was remembered or revised since a time, oldest first, across all users of a space.
   * A memory whose latest revision no longer lists the AI index, or is a tombstone, is left out.
   */
  readRevised(input: ReadSessionMemoriesInput): Promise<ReadSessionMemoriesResult>;
  /**
   * Reads the latest revision of each memory, across all users of a space, in the order given. A
   * memory that is missing, forgotten, or no longer lists the AI index is left out.
   */
  readByIds(input: ReadSessionMemoriesByIdsInput): Promise<SessionMemory[]>;
  /** Returns the ids of the memories forgotten since a time, across all users of a space. */
  readForgotten(
    input: ReadForgottenSessionMemoriesInput
  ): Promise<ReadForgottenSessionMemoriesResult>;
  /** Returns the latest revision of each memory, tombstones included, across all users of a space. */
  readLatest(input: ReadLatestSessionMemoriesInput): Promise<Map<string, StoredSessionMemory>>;
}
