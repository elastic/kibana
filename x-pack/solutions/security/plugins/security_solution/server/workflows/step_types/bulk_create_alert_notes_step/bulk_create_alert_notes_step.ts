/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { createServerStepDefinition } from '@kbn/workflows-extensions/server';
import { BULK_CREATE_ALERT_NOTES_URL } from '../../../../common/constants';
import type { BulkCreateAlertNotesResponse } from '../../../../common/api/timeline';
import { bulkCreateAlertNotesStepCommonDefinition } from '../../../../common/workflows/step_types/bulk_create_alert_notes_step/bulk_create_alert_notes_step_common';
import { toApiExecutionError } from '../../utils/to_api_execution_error';

export const bulkCreateAlertNotesStepDefinition = createServerStepDefinition({
  ...bulkCreateAlertNotesStepCommonDefinition,
  handler: async (context) => {
    const { text, alert_ids: alertIds } = context.input;

    let response: BulkCreateAlertNotesResponse;
    try {
      ({ body: response } =
        await context.contextManager.callKibanaApi<BulkCreateAlertNotesResponse>({
          method: 'POST',
          path: BULK_CREATE_ALERT_NOTES_URL,
          headers: { 'elastic-api-version': '2023-10-31' },
          body: { notes: [{ alert_ids: [...new Set(alertIds)], note: text }] },
        }));
    } catch (error) {
      throw toApiExecutionError(error, 'add note to alerts');
    }

    const { created } = response;
    const failed = response.errors.map(({ alert_id: alertId, message }) => ({
      alert_id: alertId,
      message,
    }));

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
