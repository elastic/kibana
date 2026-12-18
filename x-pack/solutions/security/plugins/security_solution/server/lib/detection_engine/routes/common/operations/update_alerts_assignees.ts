/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { uniq } from 'lodash/fp';
import type { Indices } from '@elastic/elasticsearch/lib/api/types';

import type { SecuritySolutionRequestHandlerContext } from '../../../../../types';
import type { SetAlertAssigneesRequestBody } from '../../../../../../common/api/detection_engine/alert_assignees';
import {
  auditAlertUpdateFailure,
  auditAlertUpdateIntent,
  auditAlertUpdateResponseFailure,
  type AuditAlertUpdateTarget,
} from './audit_alert_updates';
import type { UpdateByQueryRequestWithRuntimeMappings } from '../../signals/alert_query_runtime_mappings';
import { buildAlertsQuerySelection, type AlertsQuerySelection } from './alerts_query_selection';
import { getPartialUpdateResult } from './partial_alerts_update';

/** The alerts that a request changes: a list of ids, or a query with its options. */
export type AlertsAssigneesSelector =
  | { ids: string[] }
  | (AlertsQuerySelection & { conflicts?: 'abort' | 'proceed' });

type UpdateAlertsAssigneesArgs = {
  context: SecuritySolutionRequestHandlerContext;
  index: Indices;
  assignees: SetAlertAssigneesRequestBody['assignees'];
} & AlertsAssigneesSelector;

interface SelectorRequestParts {
  target: AuditAlertUpdateTarget;
  selection: Pick<
    UpdateByQueryRequestWithRuntimeMappings,
    'query' | 'conflicts' | 'runtime_mappings'
  >;
}

/**
 * Adds/removes assignees on the alerts matching the provided `ids` or `query` within `index`.
 * Returns the raw `updateByQuery` response; throws on Elasticsearch errors.
 */
export const updateAlertsAssignees = async (args: UpdateAlertsAssigneesArgs) => {
  const { context, index, assignees } = args;
  const esClient = (await context.core).elasticsearch.client.asCurrentUser;
  const auditLogger = (await context.securitySolution).getAuditLogger();
  const { target, selection }: SelectorRequestParts =
    'ids' in args
      ? {
          target: { ids: args.ids },
          selection: { query: { bool: { filter: { terms: { _id: args.ids } } } } },
        }
      : {
          target: { query: args.query, operation: 'assignees' },
          selection: {
            ...buildAlertsQuerySelection(args),
            conflicts: args.conflicts ?? 'proceed',
          },
        };

  auditAlertUpdateIntent(auditLogger, target);

  const request: UpdateByQueryRequestWithRuntimeMappings = {
    index,
    refresh: true,
    script: getUpdateAlertAssigneesScript(assignees),
    ignore_unavailable: true,
    ...selection,
  };

  try {
    const response = await esClient.updateByQuery(request);
    auditAlertUpdateResponseFailure(auditLogger, target, response);
    return response;
  } catch (error) {
    // Elasticsearch throws for an update that has failures. A part of the alerts did change
    // then, so the audit log must not record a failure of all of them.
    const partialResult = getPartialUpdateResult(error);
    if (partialResult) {
      auditAlertUpdateResponseFailure(auditLogger, target, partialResult);
    } else {
      auditAlertUpdateFailure(
        auditLogger,
        target,
        error instanceof Error ? error : new Error(String(error))
      );
    }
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
