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
  revisedAt: string;
}

export interface RememberInput {
  /** Revises the memory with this id, which must be an active memory in the scope. The revision replaces it in full. */
  id?: string;
  sessionId: string;
  content: string;
  aiIndexIds?: readonly string[];
  attributes?: Readonly<Record<string, string>>;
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

export interface ReadSessionMemoriesResult {
  /** The latest revision of each memory that was revised in the window, skipping forgotten ones. */
  memories: SessionMemory[];
  /** Where the read stopped, set only when it looked at `size` revisions: more may follow. */
  next?: { revisedAt: string; id: string };
}

export interface SearchSessionMemoriesInput {
  readonly query: string;
  /** When omitted or empty, searches across all sessions in scope. */
  readonly sessionIds?: readonly string[];
}

/** A memory as recall returns it. */
export type RecalledSessionMemory = Pick<
  SessionMemory,
  'id' | 'sessionId' | 'content' | 'attributes' | 'revisedAt'
>;

/**
 * Nothing refreshes the stream, so a write is visible only after the next refresh. A revise or a
 * forget right after `remember` can still miss that write.
 */
export interface SessionMemoryService {
  /**
   * Writes a new memory, or a revision of `input.id`, and returns the memory's id. Throws
   * `SessionMemoryNotFoundError` when `input.id` is missing, forgotten, or out of scope.
   */
  remember(scope: SessionMemoryScope, input: RememberInput): Promise<{ id: string }>;
  /**
   * Tombstones each memory, keeping its revisions until retention removes them, and returns one
   * result per unique id in request order.
   */
  forget(scope: SessionMemoryScope, ids: readonly string[]): Promise<ForgetResult[]>;
  /**
   * Returns the live memories in scope that best match the query, in hybrid rank order. Throws for
   * more than `MAX_RECALL_SESSION_IDS` unique session ids.
   */
  search(
    scope: SessionMemoryScope,
    input: SearchSessionMemoriesInput
  ): Promise<RecalledSessionMemory[]>;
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
}
