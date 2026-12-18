/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import {
  isTaskDocumentMissingError,
  isTaskSavedObjectNotFoundError,
} from './is_task_not_found_error';
import { SavedObjectsErrorHelpers } from '@kbn/core/server';
import { v4 as uuidv4 } from 'uuid';

describe('isTaskSavedObjectNotFoundError', () => {
  test('identifies SavedObjects Not Found errors', () => {
    const id = uuidv4();
    // ensure the error created by SO parses as a string with the format we expect
    expect(
      `${SavedObjectsErrorHelpers.createGenericNotFoundError('task', id)}`.includes(`task/${id}`)
    ).toBe(true);

    const errorBySavedObjectsHelper = SavedObjectsErrorHelpers.createGenericNotFoundError(
      'task',
      id
    );

    expect(isTaskSavedObjectNotFoundError(errorBySavedObjectsHelper, id)).toBe(true);
  });

  test('identifies generic errors', () => {
    const id = uuidv4();
    expect(isTaskSavedObjectNotFoundError(new Error(`not found`), id)).toBe(false);
  });
});

describe('isTaskDocumentMissingError', () => {
  test.each([
    [
      'identifies a bulk update item for a missing document',
      { type: 'task', id: 'foo', status: 404, error: { type: 'document_missing_exception' } },
      true,
    ],
    [
      'rejects a bulk update item for a missing index',
      { type: 'task', id: 'foo', status: 404, error: { type: 'index_not_found_exception' } },
      false,
    ],
    ['rejects a generic error', new Error('document missing'), false],
  ])('%s', (_description, error, expected) => {
    expect(isTaskDocumentMissingError(error)).toBe(expected);
  });
});
