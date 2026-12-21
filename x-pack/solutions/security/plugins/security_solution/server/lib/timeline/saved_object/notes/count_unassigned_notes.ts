/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import * as Boom from '@hapi/boom';
import { chunk } from 'lodash';
import type { SavedObjectsClientContract } from '@kbn/core/server';
import { nodeBuilder } from '@kbn/es-query';
import type { SavedObjectNoteWithoutExternalRefs } from '../../../../../common/types/timeline/note/saved_object';
import { MAX_NOTES_PER_DOCUMENT } from '../../../../../common/constants';
import { noteSavedObjectType, timelineSavedObjectType } from '../../saved_object_mappings';

// Keeps the OR filter under Elasticsearch's minimum boolean clause limit of 1,024.
const MAX_DOCUMENT_IDS_PER_QUERY = 500;

export const tooManyUnassignedNotesError = () =>
  Boom.forbidden(
    `Cannot create more than ${MAX_NOTES_PER_DOCUMENT} notes per document without associating them to a timeline`
  );

/**
 * Finds the given documents that already have MAX_NOTES_PER_DOCUMENT notes not associated with a timeline.
 */
export const findDocumentsAtUnassignedNotesLimit = async (
  savedObjectsClient: SavedObjectsClientContract,
  documentIds: readonly string[]
): Promise<Set<string>> => {
  if (documentIds.length === 0) {
    return new Set();
  }
  const eventIdField = `${noteSavedObjectType}.attributes.eventId`;
  const responses = await Promise.all(
    chunk(documentIds, MAX_DOCUMENT_IDS_PER_QUERY).map((ids) =>
      savedObjectsClient.find<
        SavedObjectNoteWithoutExternalRefs,
        { documents: { buckets: Array<{ key: string }> } }
      >({
        type: noteSavedObjectType,
        hasReference: { type: timelineSavedObjectType, id: '' },
        filter: nodeBuilder.or(ids.map((id) => nodeBuilder.is(eventIdField, id))),
        perPage: 0,
        aggs: {
          documents: {
            terms: {
              field: eventIdField,
              include: ids,
              size: ids.length,
              min_doc_count: MAX_NOTES_PER_DOCUMENT,
            },
          },
        },
      })
    )
  );

  return new Set(
    responses.flatMap(
      ({ aggregations }) => aggregations?.documents.buckets.map(({ key }) => key) ?? []
    )
  );
};
