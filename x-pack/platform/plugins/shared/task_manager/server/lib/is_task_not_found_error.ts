/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { SavedObjectsErrorHelpers } from '@kbn/core/server';

export function isTaskSavedObjectNotFoundError(err: Error, taskId: string) {
  return SavedObjectsErrorHelpers.isNotFoundError(err) && `${err}`.includes(taskId);
}

/** Tells whether a partial update of a task was rejected because its document no longer exists. */
export function isTaskDocumentMissingError(error: unknown): boolean {
  const maybeMissing = error as { status?: number; error?: { type?: string } } | null | undefined;

  return maybeMissing?.status === 404 && maybeMissing.error?.type === 'document_missing_exception';
}
