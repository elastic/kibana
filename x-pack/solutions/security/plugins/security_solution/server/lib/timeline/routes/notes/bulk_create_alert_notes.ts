/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { estypes } from '@elastic/elasticsearch';
import type { IKibanaResponse } from '@kbn/core-http-server';
import { i18n } from '@kbn/i18n';
import type { ElasticsearchClient } from '@kbn/core/server';
import { transformError } from '@kbn/securitysolution-es-utils';
import { buildRouteValidationWithZod } from '@kbn/zod-helpers/v4';
import type { SecuritySolutionPluginRouter } from '../../../../types';
import {
  BULK_CREATE_ALERT_NOTES_LIMIT,
  BULK_CREATE_ALERT_NOTES_URL,
} from '../../../../../common/constants';
import { buildSiemResponse } from '../../../detection_engine/routes/utils';
import {
  MAX_RUNTIME_FIELDS_PER_REQUEST,
  buildRuntimeMappingsFromFieldTypes,
  mergeBulkCloseRuntimeMappings,
} from '../../../detection_engine/routes/signals/bulk_close_runtime_mappings';
import { buildFrameworkRequest } from '../../utils/common';
import {
  BulkCreateAlertNotesRequestBody,
  type BulkCreateAlertNotesResponse,
} from '../../../../../common/api/timeline';
import { bulkCreateAlertNotes } from '../../saved_object/notes/bulk_create_alert_notes';
import type { SecuritySolutionEventBus } from '../../../../events/event_bus';
import { auditAlertNotesCreate } from './audit_alert_notes';
import { findReadableAlertIds } from './find_readable_alert_ids';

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

const ALERT_SELECTOR_VALIDATION_ERROR = i18n.translate(
  'xpack.securitySolution.api.bulkCreateAlertNotes.selectorValidationError',
  {
    defaultMessage:
      'Either notes, or query with note, must be provided and not both in the same request.',
  }
);

const hasValidSelector = ({ notes, query, note }: BulkCreateAlertNotesRequestBody): boolean =>
  notes !== undefined
    ? query === undefined && note === undefined
    : query !== undefined && note !== undefined;

// The generated schema has every selector field optional, so it accepts any combination of them.
// A refinement keeps the Zod schema on the validator, which the OpenAPI generator reads.
const requestBodySchema = BulkCreateAlertNotesRequestBody.superRefine((body, context) => {
  if (!hasValidSelector(body)) {
    context.addIssue({ code: 'custom', message: ALERT_SELECTOR_VALIDATION_ERROR });
  }
});

const mapNotesToAlertIds = (
  notes: NonNullable<BulkCreateAlertNotesRequestBody['notes']>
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
          request: { body: buildRouteValidationWithZod(requestBodySchema) },
        },
        version: '2023-10-31',
      },
      async (
        context,
        request,
        response
      ): Promise<IKibanaResponse<BulkCreateAlertNotesResponse>> => {
        const siemResponse = buildSiemResponse(response);
        const {
          notes,
          query,
          runtime_fields: runtimeFields,
          runtime_mappings: passthroughRuntimeMappings,
          note,
        } = request.body;

        const runtimeFieldUnion = new Set([
          ...Object.keys(runtimeFields ?? {}),
          ...Object.keys(passthroughRuntimeMappings ?? {}),
        ]);
        if (runtimeFieldUnion.size > MAX_RUNTIME_FIELDS_PER_REQUEST) {
          return siemResponse.error({
            statusCode: 400,
            body: `runtime_fields and runtime_mappings combined are limited to ${MAX_RUNTIME_FIELDS_PER_REQUEST} entries per request, received ${runtimeFieldUnion.size} unique field names`,
          });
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
          if (query != null && note != null) {
            const alertIds = await findAlertIdsByQuery({
              esClient,
              index,
              query: query as estypes.QueryDslQueryContainer,
              runtimeMappings: mergeBulkCloseRuntimeMappings(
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
            const mapped = mapNotesToAlertIds(notes ?? []);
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
