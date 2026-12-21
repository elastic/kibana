/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { IKibanaResponse } from '@kbn/core-http-server';
import { transformError } from '@kbn/securitysolution-es-utils';
import { buildRouteValidationWithZod } from '@kbn/zod-helpers/v4';
import type { KibanaRequest, Logger } from '@kbn/core/server';
import type { AuditLogger } from '@kbn/security-plugin-types-server';
import type { SecuritySolutionPluginRouter } from '../../../../types';
import {
  BULK_CREATE_ALERT_NOTES_LIMIT,
  BULK_CREATE_ALERT_NOTES_URL,
} from '../../../../../common/constants';
import { buildSiemResponse } from '../../../detection_engine/routes/utils';
import { buildFrameworkRequest } from '../../utils/common';
import {
  BulkCreateAlertNotesRequestBody,
  type BulkCreateAlertNotesResponse,
} from '../../../../../common/api/timeline';
import {
  bulkCreateAlertNotes,
  type CreatedAlertNotes,
} from '../../saved_object/notes/bulk_create_alert_notes';
import type { SecuritySolutionEventBus } from '../../../../events/event_bus';
import { auditAlertNotesCreate } from './audit_alert_notes';
import { findReadableAlertIds } from './find_readable_alert_ids';

const mapNotesToAlertIds = (
  notes: BulkCreateAlertNotesRequestBody['notes']
): { noteByAlertId: Map<string, string> } | { error: string } => {
  const noteByAlertId = new Map<string, string>();
  for (const { alert_ids: alertIds, note } of notes) {
    for (const alertId of new Set(alertIds)) {
      if (noteByAlertId.has(alertId)) {
        return { error: `Alert [id=${alertId}] is listed in more than one notes entry` };
      }
      if (noteByAlertId.size === BULK_CREATE_ALERT_NOTES_LIMIT) {
        return { error: `notes list more than ${BULK_CREATE_ALERT_NOTES_LIMIT} alerts` };
      }
      noteByAlertId.set(alertId, note);
    }
  }
  return { noteByAlertId };
};

const reportAlertNotesCreate = ({
  logger,
  auditLogger,
  eventBus,
  request,
  result,
}: {
  logger: Logger;
  auditLogger: AuditLogger | undefined;
  eventBus: SecuritySolutionEventBus | undefined;
  request: KibanaRequest;
  result: CreatedAlertNotes;
}): void => {
  try {
    auditAlertNotesCreate(auditLogger, result);
    if (eventBus) {
      for (const { noteId, createdBy, eventId } of result.created) {
        if (createdBy && eventId) {
          void eventBus.emitNoteCreated(request, { noteId, createdBy, documentId: eventId });
        }
      }
    }
  } catch (err) {
    logger.warn(`Failed to audit or emit events for bulk created alert notes: ${err}`);
  }
};

export const bulkCreateAlertNotesRoute = (
  router: SecuritySolutionPluginRouter,
  logger: Logger,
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
      access: 'public',
      options: {
        availability: {
          since: '9.7.0',
          stability: 'tech_preview',
        },
      },
    })
    .addVersion(
      {
        validate: {
          request: { body: buildRouteValidationWithZod(BulkCreateAlertNotesRequestBody) },
        },
        version: '2023-10-31',
      },
      async (
        context,
        request,
        response
      ): Promise<IKibanaResponse<BulkCreateAlertNotesResponse>> => {
        const siemResponse = buildSiemResponse(response);

        const mapped = mapNotesToAlertIds(request.body.notes);
        if ('error' in mapped) {
          return siemResponse.error({ statusCode: 400, body: mapped.error });
        }
        const { noteByAlertId } = mapped;

        try {
          const [core, securitySolution] = await Promise.all([
            context.core,
            context.securitySolution,
          ]);

          const readableAlertIds = await findReadableAlertIds({
            esClient: core.elasticsearch.client.asCurrentUser,
            index: securitySolution.getAppClient().getAlertsIndex(),
            alertIds: [...noteByAlertId.keys()],
          });
          const notFoundErrors = [...noteByAlertId.keys()]
            .filter((alertId) => !readableAlertIds.has(alertId))
            .map((alertId) => ({
              alert_id: alertId,
              message: 'Alert not found',
              status_code: 404,
            }));

          const frameworkRequest = await buildFrameworkRequest(context, request);
          const { created, errors } = await bulkCreateAlertNotes({
            request: frameworkRequest,
            noteByAlertId: new Map(
              [...noteByAlertId].filter(([alertId]) => readableAlertIds.has(alertId))
            ),
          });
          const result = { created, errors: [...notFoundErrors, ...errors] };
          reportAlertNotesCreate({
            logger,
            auditLogger: securitySolution.getAuditLogger(),
            eventBus,
            request,
            result,
          });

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
