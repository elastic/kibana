/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { IKibanaResponse } from '@kbn/core-http-server';
import { transformError } from '@kbn/securitysolution-es-utils';
import { buildRouteValidationWithZod } from '@kbn/zod-helpers/v4';
import type { SecuritySolutionPluginRouter } from '../../../../types';
import { BULK_CREATE_ALERT_NOTES_URL } from '../../../../../common/constants';
import { buildSiemResponse } from '../../../detection_engine/routes/utils';
import { buildFrameworkRequest } from '../../utils/common';
import {
  BulkCreateAlertNotesRequestBody,
  type BulkCreateAlertNotesResponse,
} from '../../../../../common/api/timeline';
import { bulkCreateAlertNotes } from '../../saved_object/notes/bulk_create_alert_notes';
import type { SecuritySolutionEventBus } from '../../../../events/event_bus';
import { auditAlertNotesCreate } from './audit_alert_notes';
import { findReadableAlertIds } from './find_readable_alert_ids';

export const bulkCreateAlertNotesRoute = (
  router: SecuritySolutionPluginRouter,
  eventBus?: SecuritySolutionEventBus
) => {
  router.versioned
    .post({
      path: BULK_CREATE_ALERT_NOTES_URL,
      security: {
        authz: {
          requiredPrivileges: ['notes_write'],
        },
      },
      access: 'internal',
    })
    .addVersion(
      {
        validate: {
          request: { body: buildRouteValidationWithZod(BulkCreateAlertNotesRequestBody) },
        },
        version: '1',
      },
      async (
        context,
        request,
        response
      ): Promise<IKibanaResponse<BulkCreateAlertNotesResponse>> => {
        const siemResponse = buildSiemResponse(response);

        try {
          const [core, securitySolution] = await Promise.all([
            context.core,
            context.securitySolution,
          ]);
          const { alert_ids: alertIds, note } = request.body;

          const readableAlertIds = await findReadableAlertIds({
            esClient: core.elasticsearch.client.asCurrentUser,
            index: securitySolution.getAppClient().getAlertsIndex(),
            alertIds,
          });
          const notFoundErrors = [...new Set(alertIds)]
            .filter((alertId) => !readableAlertIds.has(alertId))
            .map((alertId) => ({
              alert_id: alertId,
              message: 'Alert not found',
              status_code: 404,
            }));

          const frameworkRequest = await buildFrameworkRequest(context, request);
          const { created, errors } = await bulkCreateAlertNotes({
            request: frameworkRequest,
            alertIds: [...readableAlertIds],
            note,
          });
          const result = { created, errors: [...notFoundErrors, ...errors] };
          auditAlertNotesCreate(securitySolution.getAuditLogger(), result);

          if (eventBus) {
            for (const { noteId, createdBy, eventId } of result.created) {
              if (createdBy && eventId) {
                void eventBus.emitNoteCreated(request, { noteId, createdBy, documentId: eventId });
              }
            }
          }

          return response.ok({
            body: {
              created: result.created.flatMap(({ noteId, eventId }) =>
                eventId ? [{ alert_id: eventId, note_id: noteId }] : []
              ),
              errors: result.errors,
            },
          });
        } catch (err) {
          const error = transformError(err);
          return siemResponse.error({
            body: error.message,
            statusCode: error.statusCode,
          });
        }
      }
    );
};
