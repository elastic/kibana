/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { chunk } from 'lodash';
import { transformError } from '@kbn/securitysolution-es-utils';
import type { FrameworkRequest } from '../../../framework';
import type { BulkCreateAlertNotesResponse, Note } from '../../../../../common/api/timeline';
import { createNote } from './saved_object';

const CONCURRENT_NOTE_CREATES = 100;

export interface CreatedAlertNotes {
  created: Note[];
  errors: BulkCreateAlertNotesResponse['errors'];
}

/**
 * Creates one independent note per alert and collects per-alert failures instead of throwing.
 * Takes one note per alert, because concurrent creates on one alert can pass its note limit.
 */
export const bulkCreateAlertNotes = async ({
  request,
  noteByAlertId,
}: {
  request: FrameworkRequest;
  noteByAlertId: ReadonlyMap<string, string>;
}): Promise<CreatedAlertNotes> => {
  const result: CreatedAlertNotes = { created: [], errors: [] };

  for (const batch of chunk([...noteByAlertId], CONCURRENT_NOTE_CREATES)) {
    const settled = await Promise.allSettled(
      batch.map(([alertId, note]) =>
        createNote({
          request,
          noteId: null,
          note: { eventId: alertId, note, timelineId: '' },
        })
      )
    );

    settled.forEach((outcome, index) => {
      if (outcome.status === 'fulfilled') {
        result.created.push(outcome.value.note);
        return;
      }
      const { message, statusCode } = transformError(outcome.reason);
      result.errors.push({ alert_id: batch[index][0], message, status_code: statusCode });
    });
  }

  return result;
};
