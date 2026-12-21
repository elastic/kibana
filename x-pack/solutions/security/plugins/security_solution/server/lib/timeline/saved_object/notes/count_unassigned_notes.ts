/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { nodeBuilder } from '@kbn/es-query';
import * as Boom from '@hapi/boom';
import type { SavedObjectsClientContract } from '@kbn/core/server';
import type { SavedObjectNoteWithoutExternalRefs } from '../../../../../common/types/timeline/note/saved_object';
import { MAX_NOTES_PER_DOCUMENT } from '../../../../../common/constants';
import { noteSavedObjectType, timelineSavedObjectType } from '../../saved_object_mappings';

export const tooManyUnassignedNotesError = () =>
  Boom.forbidden(
    `Cannot create more than ${MAX_NOTES_PER_DOCUMENT} notes per document without associating them to a timeline`
  );

/*
 * Count notes that are not associated with the timeline & are linked to given document
 */
export const countUnassignedNotesLinkedToDocument = async (
  savedObjectsClient: SavedObjectsClientContract,
  documentId: string
) => {
  const notesCount = await savedObjectsClient.find<SavedObjectNoteWithoutExternalRefs>({
    type: noteSavedObjectType,
    hasReference: { type: timelineSavedObjectType, id: '' },
    filter: nodeBuilder.is(`${noteSavedObjectType}.attributes.eventId`, documentId),
    perPage: 0,
  });

  return notesCount.total;
};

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
  const { aggregations } = await savedObjectsClient.find<
    SavedObjectNoteWithoutExternalRefs,
    { documents: { buckets: Array<{ key: string }> } }
  >({
    type: noteSavedObjectType,
    hasReference: { type: timelineSavedObjectType, id: '' },
    perPage: 0,
    aggs: {
      documents: {
        terms: {
          field: `${noteSavedObjectType}.attributes.eventId`,
          include: [...documentIds],
          size: documentIds.length,
          min_doc_count: MAX_NOTES_PER_DOCUMENT,
        },
      },
    },
  });

  return new Set(aggregations?.documents.buckets.map(({ key }) => key));
};
