/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { uniq } from 'lodash/fp';
import type {
  Indices,
  MappingRuntimeFields,
  QueryDslQueryContainer,
  UpdateByQueryRequest,
} from '@elastic/elasticsearch/lib/api/types';

import type { SecuritySolutionRequestHandlerContext } from '../../../../../types';
import type { SetAlertAssigneesRequestBody } from '../../../../../../common/api/detection_engine/alert_assignees';
import {
  auditAlertUpdateFailure,
  auditAlertUpdateIntent,
  auditAlertUpdateResponseFailure,
  type AuditAlertUpdateTarget,
} from './audit_alert_updates';

type UpdateAlertsAssigneesArgs = {
  context: SecuritySolutionRequestHandlerContext;
  index: Indices;
  assignees: SetAlertAssigneesRequestBody['assignees'];
} & (
  | { ids: string[] }
  | {
      query: QueryDslQueryContainer;
      conflicts?: 'abort' | 'proceed';
      runtimeMappings?: MappingRuntimeFields;
    }
);

/**
 * Adds/removes assignees on the alerts matching the provided `ids` or `query` within `index`.
 * Returns the raw `updateByQuery` response; throws on Elasticsearch errors.
 */
export const updateAlertsAssignees = async (args: UpdateAlertsAssigneesArgs) => {
  const { context, index, assignees } = args;
  const esClient = (await context.core).elasticsearch.client.asCurrentUser;
  const auditLogger = (await context.securitySolution).getAuditLogger();
  const target: AuditAlertUpdateTarget =
    'ids' in args ? { ids: args.ids } : { query: args.query, operation: 'assignees' };
  const filter = 'ids' in args ? { terms: { _id: args.ids } } : args.query;

  auditAlertUpdateIntent(auditLogger, target);

  const runtimeMappings = 'query' in args ? args.runtimeMappings : undefined;
  // `_update_by_query` accepts `runtime_mappings`. The JavaScript client has no type for the
  // field. This type adds it, so the code does not suppress a type error.
  const request: UpdateByQueryRequest & { runtime_mappings?: MappingRuntimeFields } = {
    index,
    refresh: true,
    script: getUpdateAlertAssigneesScript(assignees),
    query: { bool: { filter } },
    ignore_unavailable: true,
    ...('query' in args ? { conflicts: args.conflicts ?? 'proceed' } : {}),
    ...(runtimeMappings ? { runtime_mappings: runtimeMappings } : {}),
  };

  try {
    const response = await esClient.updateByQuery(request);
    auditAlertUpdateResponseFailure(auditLogger, target, response);
    return response;
  } catch (error) {
    auditAlertUpdateFailure(
      auditLogger,
      target,
      error instanceof Error ? error : new Error(String(error))
    );
    throw error;
  }
};

export const getUpdateAlertAssigneesScript = (
  assignees: SetAlertAssigneesRequestBody['assignees']
) => {
  const assigneesToAdd = uniq(assignees.add);
  const assigneesToRemove = uniq(assignees.remove);

  return {
    params: { assigneesToAdd, assigneesToRemove },
    source: `List newAssigneesArray = [];
        if (ctx._source["kibana.alert.workflow_assignee_ids"] != null) {
          for (assignee in ctx._source["kibana.alert.workflow_assignee_ids"]) {
            if (!params.assigneesToRemove.contains(assignee)) {
              newAssigneesArray.add(assignee);
            }
          }
          for (assignee in params.assigneesToAdd) {
            if (!newAssigneesArray.contains(assignee)) {
              newAssigneesArray.add(assignee)
            }
          }
          ctx._source["kibana.alert.workflow_assignee_ids"] = newAssigneesArray;
        } else {
          ctx._source["kibana.alert.workflow_assignee_ids"] = params.assigneesToAdd;
        }
        `,
    lang: 'painless',
  };
};
