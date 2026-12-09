/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { chunk } from 'lodash';
import { createServerStepDefinition } from '@kbn/workflows-extensions/server';
import { BULK_CREATE_ALERT_NOTES_URL } from '../../../../common/constants';
import type { BulkCreateAlertNotesResponse } from '../../../../common/api/timeline';
import { bulkCreateAlertNotesStepCommonDefinition } from '../../../../common/workflows/step_types/bulk_create_alert_notes_step/bulk_create_alert_notes_step_common';
import { toApiExecutionError } from '../../utils/to_api_execution_error';

// Each created note echoes the full note text, so batches keep responses under the 10 MiB API cap.
const ALERTS_PER_REQUEST = 100;

export const bulkCreateAlertNotesStepDefinition = createServerStepDefinition({
  ...bulkCreateAlertNotesStepCommonDefinition,
  handler: async (context) => {
    const { text, alert_ids: alertIds } = context.input;

    const created: Array<{ note_id: string; alert_id: string }> = [];
    const failed: Array<{ alert_id: string; message: string }> = [];

    const batches = chunk([...new Set(alertIds)], ALERTS_PER_REQUEST);
    let lastError: unknown;
    let failedBatches = 0;

    for (const batch of batches) {
      try {
        const {
          body: { created: batchCreated, errors },
        } = await context.contextManager.callKibanaApi<BulkCreateAlertNotesResponse>({
          method: 'POST',
          path: BULK_CREATE_ALERT_NOTES_URL,
          headers: { 'elastic-api-version': '1' },
          body: { alert_ids: batch, note: text },
        });
        for (const { noteId, eventId } of batchCreated) {
          if (eventId) {
            created.push({ note_id: noteId, alert_id: eventId });
          }
        }
        for (const { alert_id: alertId, message } of errors) {
          failed.push({ alert_id: alertId, message });
        }
      } catch (error) {
        lastError = error;
        failedBatches++;
        const { message } = toApiExecutionError(error, 'add note to alerts');
        for (const alertId of batch) {
          failed.push({ alert_id: alertId, message });
        }
      }
    }

    if (failedBatches === batches.length) {
      throw toApiExecutionError(lastError, 'add note to alerts');
    }

    return {
      output: {
        success: failed.length === 0,
        created,
        failed,
        message: `Created ${created.length} ${created.length === 1 ? 'note' : 'notes'}, ${
          failed.length
        } ${failed.length === 1 ? 'alert' : 'alerts'} failed`,
      },
    };
  },
});
