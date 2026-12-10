/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { AuditLogger } from '@kbn/security-plugin-types-server';
import type { BulkCreateAlertNotesResponse } from '../../../../../common/api/timeline';
import { noteSavedObjectType } from '../../saved_object_mappings/notes';

const NOTE_CREATE_ACTION = 'note_create';

/** Logs one `note_create` event per alert: success for each created note, failure for each error. */
export const auditAlertNotesCreate = (
  auditLogger: AuditLogger | undefined,
  { created, errors }: BulkCreateAlertNotesResponse
): void => {
  for (const { noteId, eventId } of created) {
    auditLogger?.log({
      message: `User has created note [id=${noteId}] on alert [id=${eventId}]`,
      event: {
        action: NOTE_CREATE_ACTION,
        category: ['database'],
        type: ['creation'],
        outcome: 'success',
      },
      kibana: { saved_object: { type: noteSavedObjectType, id: noteId } },
    });
  }
  for (const { alert_id: alertId, message } of errors) {
    auditLogger?.log({
      message: `Failed attempt to create a note on alert [id=${alertId}]`,
      event: {
        action: NOTE_CREATE_ACTION,
        category: ['database'],
        type: ['creation'],
        outcome: 'failure',
      },
      error: { message },
    });
  }
};
