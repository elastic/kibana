/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { RouteValidationFunction } from '@kbn/core/server';
import type { estypes } from '@elastic/elasticsearch';
import { buildRouteValidationWithZod } from '@kbn/zod-helpers/v4';
import {
  ALERTS_API_ALL,
  ALERTS_API_UPDATE_DEPRECATED_PRIVILEGE,
} from '@kbn/security-solution-features/constants';
import { ALERT_WORKFLOW_ASSIGNEE_IDS } from '@kbn/rule-data-utils';
import { SetAlertAssigneesRequestBody } from '../../../../../common/api/detection_engine/alert_assignees';
import {
  SetAlertAssigneesByIds,
  SetAlertAssigneesByQuery,
} from '../../../../../common/api/detection_engine/model';
import type { SecuritySolutionPluginRouter } from '../../../../types';
import {
  DEFAULT_ALERTS_INDEX,
  DETECTION_ENGINE_ALERT_ASSIGNEES_URL,
} from '../../../../../common/constants';
import { buildSiemResponse } from '../utils';
import {
  validateAlertAssigneesArrays,
  validateAlertAssigneesCount,
} from '../common/validators/validate_alert_arrays';
import { hasExactlyOneAlertSelector } from '../common/validators/validate_alert_selector';
import {
  ALERT_RUNTIME_MAPPINGS_COUNT_VALIDATION_ERROR,
  ALERT_SELECTOR_VALIDATION_ERROR,
} from './translations';
import {
  mergeAlertQueryRuntimeMappings,
  MAX_RUNTIME_FIELDS_PER_REQUEST,
} from './alert_query_runtime_mappings';
import { updateAlertsAssignees } from '../common/operations/update_alerts_assignees';
import { withSiemErrorHandling } from '../with_siem_error_handling';
import type { SecuritySolutionEventBus } from '../../../../events/event_bus';
import {
  MAX_ALERTS_PER_TRIGGER,
  MAX_ASSIGNEE_UID_LENGTH,
  MAX_ASSIGNEES_PER_OPERATION,
} from '../../../../../common/workflows/triggers';
import {
  prefetchChangedListFieldIds,
  prefetchChangedListFieldIdsByQuery,
} from '../common/operations/prefetch_changed_list_fields';

const validateByIds = buildRouteValidationWithZod(SetAlertAssigneesByIds);
const validateByQuery = buildRouteValidationWithZod(SetAlertAssigneesByQuery);

// The generated union would accept a body with both keys and silently drop one of them. It also
// reports the errors of both branches, so a caller who sends a `query` reads that `ids` is
// missing. The selector check picks the branch, and the message names only the keys they sent.
const validateBody: RouteValidationFunction<SetAlertAssigneesRequestBody> = (body, validation) => {
  if (typeof body !== 'object' || body === null || !hasExactlyOneAlertSelector(body)) {
    return validation.badRequest(ALERT_SELECTOR_VALIDATION_ERROR);
  }
  return 'ids' in body ? validateByIds(body, validation) : validateByQuery(body, validation);
};

// The OpenAPI generator recovers the Zod schema from `_sourceSchema` on the validator.
// The wrapper must carry the property, or the route documents an empty request body.
Object.assign(validateBody, { _sourceSchema: SetAlertAssigneesRequestBody });

export const setAlertAssigneesRoute = (
  router: SecuritySolutionPluginRouter,
  eventBus?: SecuritySolutionEventBus
) => {
  router.versioned
    .post({
      path: DETECTION_ENGINE_ALERT_ASSIGNEES_URL,
      access: 'public',
      security: {
        authz: {
          requiredPrivileges: [
            { anyRequired: [ALERTS_API_ALL, ALERTS_API_UPDATE_DEPRECATED_PRIVILEGE] },
          ],
        },
      },
    })
    .addVersion(
      {
        version: '2023-10-31',
        validate: {
          request: {
            body: validateBody,
          },
        },
      },
      async (context, request, response) => {
        const siemResponse = buildSiemResponse(response);
        const { body } = request;
        const { assignees } = body;

        const validationErrors = validateAlertAssigneesArrays(assignees);
        if (validationErrors.length) {
          return siemResponse.error({ statusCode: 400, body: validationErrors });
        }

        // Only the `query` path is restrained. The `ids` path is already public, and a limit there
        // would reject requests that work today.
        const countError = 'query' in body ? validateAlertAssigneesCount(assignees) : undefined;
        if (countError) {
          return siemResponse.error({ statusCode: 400, body: countError });
        }

        // The schema has `maxProperties: 100`. The generated Zod schema does not keep the
        // limit, so the route counts the entries. Each entry runs a script on every alert.
        const passthroughRuntimeMappings = 'query' in body ? body.runtime_mappings : undefined;
        if (Object.keys(passthroughRuntimeMappings ?? {}).length > MAX_RUNTIME_FIELDS_PER_REQUEST) {
          return siemResponse.error({
            statusCode: 400,
            body: ALERT_RUNTIME_MAPPINGS_COUNT_VALIDATION_ERROR(MAX_RUNTIME_FIELDS_PER_REQUEST),
          });
        }
        // The converter sets `on_script_error` to `continue`. It sends only `type`,
        // `script.source` and `format` to Elasticsearch.
        const runtimeMappings = mergeAlertQueryRuntimeMappings(
          undefined,
          passthroughRuntimeMappings
        );

        const securitySolution = await context.securitySolution;
        const spaceId = securitySolution?.getSpaceId() ?? 'default';
        const index = `${DEFAULT_ALERTS_INDEX}-${spaceId}`;

        const allValidAssigneesToAdd = assignees.add.filter(
          (uid) => uid.length <= MAX_ASSIGNEE_UID_LENGTH
        );
        const allValidAssigneesToRemove = assignees.remove.filter(
          (uid) => uid.length <= MAX_ASSIGNEE_UID_LENGTH
        );
        const cappedAssigneesToAdd = allValidAssigneesToAdd.slice(0, MAX_ASSIGNEES_PER_OPERATION);
        const cappedAssigneesToRemove = allValidAssigneesToRemove.slice(
          0,
          MAX_ASSIGNEES_PER_OPERATION
        );
        const operationTruncated =
          allValidAssigneesToAdd.length !== assignees.add.length ||
          allValidAssigneesToRemove.length !== assignees.remove.length ||
          allValidAssigneesToAdd.length > MAX_ASSIGNEES_PER_OPERATION ||
          allValidAssigneesToRemove.length > MAX_ASSIGNEES_PER_OPERATION;
        // Suppress the event if the prefetch fails: the delta is unknown and emitting
        // request intent as an observed fact violates the fact-style payload contract.
        let changedAlertIds: string[] = [];
        let assigneesActuallyAdded = cappedAssigneesToAdd;
        let assigneesActuallyRemoved = cappedAssigneesToRemove;
        let prefetchTruncated = false;
        if (eventBus) {
          try {
            const esClient = (await context.core).elasticsearch.client.asCurrentUser;
            const prefetchArgs = [
              ALERT_WORKFLOW_ASSIGNEE_IDS,
              assignees.add,
              assignees.remove,
              cappedAssigneesToAdd,
              cappedAssigneesToRemove,
            ] as const;
            const prefetched =
              'ids' in body
                ? {
                    ...(await prefetchChangedListFieldIds(
                      esClient,
                      index,
                      body.ids,
                      ...prefetchArgs
                    )),
                    truncated: false,
                  }
                : await prefetchChangedListFieldIdsByQuery(
                    esClient,
                    index,
                    body.query as estypes.QueryDslQueryContainer,
                    ...prefetchArgs,
                    runtimeMappings
                  );
            changedAlertIds = prefetched.changedIds;
            assigneesActuallyAdded = prefetched.actualAdded;
            assigneesActuallyRemoved = prefetched.actualRemoved;
            prefetchTruncated = prefetched.truncated;
          } catch {
            // prefetch failure is non-blocking; changedAlertIds stays empty, suppressing the event
          }
        }

        return withSiemErrorHandling(response, async () => {
          const result = await updateAlertsAssignees(
            'ids' in body
              ? { context, index, ids: body.ids, assignees }
              : {
                  context,
                  index,
                  query: body.query as estypes.QueryDslQueryContainer,
                  conflicts: body.conflicts,
                  assignees,
                  runtimeMappings,
                }
          );
          // Elasticsearch can skip every matched alert on a version conflict and still answer
          // with a success. The prefetch list then names alerts that did not change.
          if (eventBus && changedAlertIds.length > 0 && result.updated) {
            void eventBus.emitAlertAssigneesChanged(request, {
              alertIds: changedAlertIds.slice(0, MAX_ALERTS_PER_TRIGGER),
              assigneesAdded: assigneesActuallyAdded,
              assigneesRemoved: assigneesActuallyRemoved,
              truncated:
                changedAlertIds.length > MAX_ALERTS_PER_TRIGGER ||
                operationTruncated ||
                prefetchTruncated,
              versionConflicts: result.version_conflicts,
              failedUpdates: result.failures?.length,
            });
          }
          return result;
        });
      }
    );
};
