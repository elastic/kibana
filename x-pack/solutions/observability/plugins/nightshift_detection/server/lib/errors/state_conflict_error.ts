/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

/**
 * Why a rejected create could not be confirmed as a replay. `not_visible`: the existing document
 * is not searchable yet (a rejected create does not refresh), so the write's fate is unknown.
 * `revision_mismatch`: the existing document holds a different revision. No reason: any other
 * conflict, such as an invalid transition or a lost conditional write.
 */
export type StateConflictReason = 'not_visible' | 'revision_mismatch';

/** A conditional write lost to another writer, or a create hit an existing document. */
export class StateConflictError extends Error {
  constructor(
    public readonly docId: string,
    public readonly reason?: StateConflictReason
  ) {
    super(`State document [${docId}] was changed by someone else`);
    this.name = 'StateConflictError';
  }
}
