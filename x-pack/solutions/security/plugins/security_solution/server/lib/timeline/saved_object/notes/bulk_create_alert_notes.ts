/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { SavedObjectsBulkCreateObject } from '@kbn/core/server';
import { isSavedObjectErrorResult } from '@kbn/core-saved-objects-server';
import { transformError } from '@kbn/securitysolution-es-utils';
import type { FrameworkRequest } from '../../../framework';
import type { BulkCreateAlertNotesResponse, Note } from '../../../../../common/api/timeline';
import type { SavedObjectNoteWithoutExternalRefs } from '../../../../../common/types/timeline/note/saved_object';
import { noteSavedObjectType } from '../../saved_object_mappings/notes';
import { noteFieldsMigrator } from './field_migrator';
import { convertSavedObjectToSavedNote, pickSavedNote, toNoteSavedObject } from './saved_object';
import {
  findDocumentsAtUnassignedNotesLimit,
  tooManyUnassignedNotesError,
} from './count_unassigned_notes';

const MAX_NOTES_PER_BULK_CREATE = 1000;
// Well under Elasticsearch's http.max_content_length (100 MB by default): one note can be 60,000 multi-byte characters.
const MAX_BYTES_PER_BULK_CREATE = 10 * 1024 * 1024;

export interface CreatedAlertNotes {
  created: Note[];
  errors: BulkCreateAlertNotesResponse['errors'];
}

interface PendingNote {
  alertId: string;
  object: SavedObjectsBulkCreateObject<SavedObjectNoteWithoutExternalRefs>;
  bytes: number;
}

const batchPendingNotes = (notes: readonly PendingNote[]): PendingNote[][] => {
  const batches: PendingNote[][] = [];
  let batch: PendingNote[] = [];
  let batchBytes = 0;
  for (const note of notes) {
    const isFull =
      batch.length === MAX_NOTES_PER_BULK_CREATE ||
      (batch.length > 0 && batchBytes + note.bytes > MAX_BYTES_PER_BULK_CREATE);
    if (isFull) {
      batches.push(batch);
      batch = [];
      batchBytes = 0;
    }
    batch.push(note);
    batchBytes += note.bytes;
  }
  if (batch.length > 0) {
    batches.push(batch);
  }
  return batches;
};

/**
 * Creates one independent note per alert and collects per-alert failures instead of throwing.
 * Takes one note per alert, because the note limit is checked once per alert before creating.
 */
export const bulkCreateAlertNotes = async ({
  request,
  noteByAlertId,
}: {
  request: FrameworkRequest;
  noteByAlertId: ReadonlyMap<string, string>;
}): Promise<CreatedAlertNotes> => {
  const result: CreatedAlertNotes = { created: [], errors: [] };
  const reportErrors = (alertIds: readonly string[], error: Error) => {
    const { message, statusCode } = transformError(error);
    for (const alertId of alertIds) {
      result.errors.push({ alert_id: alertId, message, status_code: statusCode });
    }
  };

  const {
    savedObjects: { client: savedObjectsClient },
  } = await request.context.core;
  const alertIds = [...noteByAlertId.keys()];

  let alertIdsAtLimit: Set<string>;
  try {
    alertIdsAtLimit = await findDocumentsAtUnassignedNotesLimit(savedObjectsClient, alertIds);
  } catch (error) {
    reportErrors(alertIds, error);
    return result;
  }
  reportErrors(
    alertIds.filter((alertId) => alertIdsAtLimit.has(alertId)),
    tooManyUnassignedNotesError()
  );

  const noteBytesByText = new Map<string, number>();
  const getNoteBytes = (note: string): number => {
    let bytes = noteBytesByText.get(note);
    if (bytes === undefined) {
      bytes = Buffer.byteLength(JSON.stringify(note));
      noteBytesByText.set(note, bytes);
    }
    return bytes;
  };

  const pendingNotes = [...noteByAlertId]
    .filter(([alertId]) => !alertIdsAtLimit.has(alertId))
    .map(([alertId, note]): PendingNote => {
      const object = {
        type: noteSavedObjectType,
        ...toNoteSavedObject(
          pickSavedNote(null, { eventId: alertId, note, timelineId: '' }, request.user)
        ),
      };
      const objectWithoutNote = { ...object, attributes: { ...object.attributes, note: '' } };
      const bytes = Buffer.byteLength(JSON.stringify(objectWithoutNote)) + getNoteBytes(note);
      return { alertId, object, bytes };
    });

  const batches = batchPendingNotes(pendingNotes);
  for (const [batchIndex, batch] of batches.entries()) {
    // The saved objects index has one shard, so the last batch's refresh also makes the earlier batches visible.
    const refresh = batchIndex === batches.length - 1 ? 'wait_for' : false;
    const response = await savedObjectsClient
      .bulkCreate<SavedObjectNoteWithoutExternalRefs>(
        batch.map(({ object }) => object),
        { refresh }
      )
      .catch((error) => {
        reportErrors(
          batch.map(({ alertId }) => alertId),
          error
        );
      });
    response?.saved_objects.forEach((savedObject, index) => {
      if (isSavedObjectErrorResult(savedObject)) {
        const { message, statusCode } = savedObject.error;
        result.errors.push({
          alert_id: batch[index].alertId,
          message,
          status_code: statusCode,
        });
        return;
      }
      result.created.push(
        convertSavedObjectToSavedNote(noteFieldsMigrator.populateFieldsFromReferences(savedObject))
      );
    });
  }

  return result;
};
