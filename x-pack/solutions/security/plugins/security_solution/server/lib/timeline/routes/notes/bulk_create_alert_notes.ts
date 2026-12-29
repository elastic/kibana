/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { estypes } from '@elastic/elasticsearch';
import type { IKibanaResponse } from '@kbn/core-http-server';
import type {
  ElasticsearchClient,
  KibanaRequest,
  Logger,
  RouteValidationFunction,
} from '@kbn/core/server';
import { transformError } from '@kbn/securitysolution-es-utils';
import { buildRouteValidationWithZod } from '@kbn/zod-helpers/v4';
import type { AuditLogger } from '@kbn/security-plugin-types-server';
import type { SecuritySolutionPluginRouter } from '../../../../types';
import {
  BULK_CREATE_ALERT_NOTES_LIMIT,
  BULK_CREATE_ALERT_NOTES_URL,
} from '../../../../../common/constants';
import { buildSiemResponse } from '../../../detection_engine/routes/utils';
import {
  buildRuntimeMappingsFromFieldTypes,
  mergeAlertQueryRuntimeMappings,
  validateRuntimeFieldsCount,
} from '../../../../utils/alert_query_runtime_mappings';
import { buildFrameworkRequest } from '../../utils/common';
import {
  BulkCreateAlertNotesByNotes,
  BulkCreateAlertNotesByQuery,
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

const ALERT_NOTES_SELECTOR_VALIDATION_ERROR =
  'Either notes, or query with note, must be provided and not both in the same request.';

const validateByNotes = buildRouteValidationWithZod(BulkCreateAlertNotesByNotes);
const validateByQuery = buildRouteValidationWithZod(BulkCreateAlertNotesByQuery);

// The generated union reports the errors of both branches, so a caller who sends a `query`
// reads that `notes` is missing. The selector check picks the branch first.
const validateBody: RouteValidationFunction<BulkCreateAlertNotesRequestBody> = (
  body,
  validation
) => {
  if (typeof body !== 'object' || body === null) {
    return validation.badRequest(ALERT_NOTES_SELECTOR_VALIDATION_ERROR);
  }
  const byNotes = 'notes' in body && !('query' in body) && !('note' in body);
  const byQuery = !('notes' in body) && 'query' in body && 'note' in body;
  if (byNotes) {
    return validateByNotes(body, validation);
  }
  if (byQuery) {
    return validateByQuery(body, validation);
  }
  return validation.badRequest(ALERT_NOTES_SELECTOR_VALIDATION_ERROR);
};

// The OpenAPI generator recovers the Zod schema from `_sourceSchema` on the validator.
// The wrapper must carry the property, or the route documents an empty request body.
Object.assign(validateBody, { _sourceSchema: BulkCreateAlertNotesRequestBody });

const findAlertIdsByQuery = async ({
  esClient,
  index,
  query,
  runtimeMappings,
}: {
  esClient: ElasticsearchClient;
  index: string;
  query: estypes.QueryDslQueryContainer;
  runtimeMappings?: estypes.MappingRuntimeFields;
}): Promise<string[]> => {
  const { hits } = await esClient.search({
    index,
    query,
    runtime_mappings: runtimeMappings,
    size: BULK_CREATE_ALERT_NOTES_LIMIT + 1,
    _source: false,
    track_total_hits: false,
    ignore_unavailable: true,
    allow_partial_search_results: false,
  });
  return hits.hits.flatMap(({ _id }) => (_id ? [_id] : []));
};

const mapNotesToAlertIds = (
  notes: BulkCreateAlertNotesByNotes['notes']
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
          request: { body: validateBody },
        },
        version: '2023-10-31',
      },
      async (
        context,
        request,
        response
      ): Promise<IKibanaResponse<BulkCreateAlertNotesResponse>> => {
        const siemResponse = buildSiemResponse(response);
        const { body } = request;
        const { runtime_fields: runtimeFields, runtime_mappings: passthroughRuntimeMappings } =
          'query' in body ? body : {};

        const runtimeFieldsCountError = validateRuntimeFieldsCount(
          runtimeFields,
          passthroughRuntimeMappings
        );
        if (runtimeFieldsCountError) {
          return siemResponse.error({ statusCode: 400, body: runtimeFieldsCountError });
        }

        try {
          const [core, securitySolution] = await Promise.all([
            context.core,
            context.securitySolution,
          ]);
          const esClient = core.elasticsearch.client.asCurrentUser;
          const index = securitySolution.getAppClient().getAlertsIndex();

          let noteByAlertId: Map<string, string>;
          let notFoundErrors: BulkCreateAlertNotesResponse['errors'] = [];
          if ('query' in body) {
            const { query, note } = body;
            const alertIds = await findAlertIdsByQuery({
              esClient,
              index,
              query: query as estypes.QueryDslQueryContainer,
              runtimeMappings: mergeAlertQueryRuntimeMappings(
                buildRuntimeMappingsFromFieldTypes(runtimeFields),
                passthroughRuntimeMappings
              ),
            });
            if (alertIds.length > BULK_CREATE_ALERT_NOTES_LIMIT) {
              return siemResponse.error({
                statusCode: 400,
                body: `The query matches more than ${BULK_CREATE_ALERT_NOTES_LIMIT} alerts`,
              });
            }
            noteByAlertId = new Map(alertIds.map((alertId) => [alertId, note]));
          } else {
            const mapped = mapNotesToAlertIds(body.notes);
            if ('error' in mapped) {
              return siemResponse.error({ statusCode: 400, body: mapped.error });
            }
            const readableAlertIds = await findReadableAlertIds({
              esClient,
              index,
              alertIds: [...mapped.noteByAlertId.keys()],
            });
            noteByAlertId = new Map(
              [...mapped.noteByAlertId].filter(([alertId]) => readableAlertIds.has(alertId))
            );
            notFoundErrors = [...mapped.noteByAlertId.keys()]
              .filter((alertId) => !readableAlertIds.has(alertId))
              .map((alertId) => ({
                alert_id: alertId,
                message: 'Alert not found',
                status_code: 404,
              }));
          }

          const frameworkRequest = await buildFrameworkRequest(context, request);
          const { created, errors } = await bulkCreateAlertNotes({
            request: frameworkRequest,
            noteByAlertId,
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
