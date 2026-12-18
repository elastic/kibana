/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type {
  IKibanaResponse,
  KibanaResponseFactory,
  RouteValidationFunction,
} from '@kbn/core/server';
import type { estypes } from '@elastic/elasticsearch';
import { buildRouteValidationWithZod } from '@kbn/zod-helpers/v4';
import { transformError } from '@kbn/securitysolution-es-utils';
import {
  ALERTS_API_ALL,
  ALERTS_API_UPDATE_DEPRECATED_PRIVILEGE,
} from '@kbn/security-solution-features/constants';
import { ALERT_WORKFLOW_ASSIGNEE_IDS } from '@kbn/rule-data-utils';
import {
  ALERT_SELECTION_OVER_LIMIT_ERROR_CODE,
  MAX_ALERTS_PER_QUERY_REQUEST,
  SetAlertAssigneesRequestBody,
  type AlertSelectionOverLimitError,
} from '../../../../../common/api/detection_engine/alert_assignees';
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
import { ALERT_SELECTION_OVER_LIMIT_ERROR, ALERT_SELECTOR_VALIDATION_ERROR } from './translations';
import { buildAlertAssigneesResponse } from './build_alert_assignees_response';
import { exceedsAlertSelectionLimit } from '../common/operations/alerts_query_selection';
import { recoverPartialUpdate } from '../common/operations/partial_alerts_update';
import {
  buildRuntimeMappingsFromPassthrough,
  validateRuntimeFieldsCount,
} from './alert_query_runtime_mappings';
import {
  updateAlertsAssignees,
  type AlertsAssigneesSelector,
} from '../common/operations/update_alerts_assignees';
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

// `siemResponse.error` cannot carry a code, and the UI needs the code.
const selectionOverLimitResponse = (response: KibanaResponseFactory): IKibanaResponse =>
  response.customError({
    statusCode: 400,
    body: {
      message: ALERT_SELECTION_OVER_LIMIT_ERROR(MAX_ALERTS_PER_QUERY_REQUEST),
      attributes: {
        code: ALERT_SELECTION_OVER_LIMIT_ERROR_CODE,
        limit: MAX_ALERTS_PER_QUERY_REQUEST,
      },
    } satisfies Pick<AlertSelectionOverLimitError, 'message' | 'attributes'>,
  });

// The event payload has a limit on the length and on the number of assignee IDs.
const capAssigneesForEvent = (assignees: SetAlertAssigneesRequestBody['assignees']) => {
  const allValidAssigneesToAdd = assignees.add.filter(
    (uid) => uid.length <= MAX_ASSIGNEE_UID_LENGTH
  );
  const allValidAssigneesToRemove = assignees.remove.filter(
    (uid) => uid.length <= MAX_ASSIGNEE_UID_LENGTH
  );
  const cappedAssigneesToAdd = allValidAssigneesToAdd.slice(0, MAX_ASSIGNEES_PER_OPERATION);
  const cappedAssigneesToRemove = allValidAssigneesToRemove.slice(0, MAX_ASSIGNEES_PER_OPERATION);
  const operationTruncated =
    allValidAssigneesToAdd.length !== assignees.add.length ||
    allValidAssigneesToRemove.length !== assignees.remove.length ||
    allValidAssigneesToAdd.length > MAX_ASSIGNEES_PER_OPERATION ||
    allValidAssigneesToRemove.length > MAX_ASSIGNEES_PER_OPERATION;
  return { cappedAssigneesToAdd, cappedAssigneesToRemove, operationTruncated };
};

// The caller must see the alerts that did change, so a partial update of a `query` is a success
// with a list of the failed alerts. An update that changed no alert stays an error. The `ids`
// path keeps the error: its callers read a 200 as a full success.
const updateAssignees = (args: Parameters<typeof updateAlertsAssignees>[0]) => {
  const update = updateAlertsAssignees(args);
  return 'query' in args ? update.catch(recoverPartialUpdate) : update;
};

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

        if ('query' in body) {
          // Only the `query` path is restrained. The `ids` path is already public, and a limit
          // there would reject requests that work today.
          // The schema has `maxProperties: 100` on `runtime_mappings`. The generated Zod schema
          // does not keep the limit, so the route checks the count. Each entry runs a script on
          // every alert.
          const countError =
            validateAlertAssigneesCount(assignees) ??
            validateRuntimeFieldsCount(body.runtime_mappings);
          if (countError) {
            return siemResponse.error({ statusCode: 400, body: countError });
          }
        }

        // The prefetch and the update read this one selector, so the two requests match the
        // same alerts.
        const selector: AlertsAssigneesSelector =
          'ids' in body
            ? { ids: body.ids }
            : {
                query: body.query as estypes.QueryDslQueryContainer,
                conflicts: body.conflicts,
                // The converter sets `on_script_error` to `continue`. It sends only `type`,
                // `script.source` and `format` to Elasticsearch.
                runtimeMappings: buildRuntimeMappingsFromPassthrough(body.runtime_mappings),
              };

        const securitySolution = await context.securitySolution;
        const spaceId = securitySolution?.getSpaceId() ?? 'default';
        const index = `${DEFAULT_ALERTS_INDEX}-${spaceId}`;
        const esClient = (await context.core).elasticsearch.client.asCurrentUser;

        const { cappedAssigneesToAdd, cappedAssigneesToRemove, operationTruncated } =
          capAssigneesForEvent(assignees);
        const prefetchChangedAlerts = async () => {
          const prefetchArgs = [
            ALERT_WORKFLOW_ASSIGNEE_IDS,
            assignees.add,
            assignees.remove,
            cappedAssigneesToAdd,
            cappedAssigneesToRemove,
          ] as const;
          return 'ids' in selector
            ? {
                ...(await prefetchChangedListFieldIds(
                  esClient,
                  index,
                  selector.ids,
                  ...prefetchArgs
                )),
                truncated: false,
              }
            : prefetchChangedListFieldIdsByQuery(esClient, index, selector, ...prefetchArgs);
        };

        try {
          // One request updates all the matched alerts. A selection without a limit can run
          // longer than the HTTP timeout, and the caller then does not know the result.
          if (
            'query' in selector &&
            (await exceedsAlertSelectionLimit(
              esClient,
              index,
              selector,
              MAX_ALERTS_PER_QUERY_REQUEST
            ))
          ) {
            return selectionOverLimitResponse(response);
          }

          // A prefetch failure does not stop the update. The route then sends no event: the
          // delta is unknown, and an event that states the request intent as a fact is wrong.
          const prefetched = eventBus
            ? await prefetchChangedAlerts().catch(() => undefined)
            : undefined;

          const result = await updateAssignees({ context, index, assignees, ...selector });

          // The route sends no event for an update that has failures. The prefetch names the
          // alerts and the assignees that change when all the alerts are updated, so it does not
          // state facts for a part of them.
          // Elasticsearch can also skip every matched alert on a version conflict and still
          // answer with a success. The prefetch list then names alerts that did not change.
          const hasFailures = (result.failures ?? []).length > 0;
          if (eventBus && prefetched?.changedIds.length && result.updated && !hasFailures) {
            void eventBus.emitAlertAssigneesChanged(request, {
              alertIds: prefetched.changedIds.slice(0, MAX_ALERTS_PER_TRIGGER),
              assigneesAdded: prefetched.actualAdded,
              assigneesRemoved: prefetched.actualRemoved,
              // The selection limit is equal to MAX_ALERTS_PER_TRIGGER, so `prefetched.truncated`
              // is true only when more alerts match between the count and the prefetch.
              truncated:
                prefetched.changedIds.length > MAX_ALERTS_PER_TRIGGER ||
                operationTruncated ||
                prefetched.truncated,
              versionConflicts: result.version_conflicts,
            });
          }
          return response.ok({ body: buildAlertAssigneesResponse(result) });
        } catch (err) {
          const error = transformError(err);
          return siemResponse.error({ body: error.message, statusCode: error.statusCode });
        }
      }
    );
};
