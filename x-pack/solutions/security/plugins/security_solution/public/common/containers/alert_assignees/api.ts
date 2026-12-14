/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { estypes } from '@elastic/elasticsearch';
import { DETECTION_ENGINE_ALERT_ASSIGNEES_URL } from '../../../../common/constants';
import type { AlertAssignees } from '../../../../common/api/detection_engine';
import type { BulkCloseRuntimeMappings } from '../../components/toolbar/bulk_actions/runtime_mappings_for_bulk_close';
import { KibanaServices } from '../../lib/kibana';

/** The alerts an assignees update applies to: explicit ids, or every alert matching a query. */
export type AlertAssigneesTarget =
  | { ids: string[] }
  | { query: Record<string, unknown>; runtimeMappings?: BulkCloseRuntimeMappings };

/** Builds the request body of the alert assignees route for a target. */
export const buildSetAlertAssigneesBody = (
  assignees: AlertAssignees,
  target: AlertAssigneesTarget
): Record<string, unknown> => {
  if ('ids' in target) {
    return { assignees, ids: target.ids };
  }
  // TODO(#21151): query-body shape depends on the final route contract (elastic/kibana#309461);
  // `runtime_mappings` is not accepted there yet and mirrors the bulk set status route.
  const { query, runtimeMappings } = target;
  return { assignees, query, conflicts: 'proceed', runtime_mappings: runtimeMappings };
};

export const setAlertAssignees = async ({
  assignees,
  target,
  signal,
}: {
  assignees: AlertAssignees;
  target: AlertAssigneesTarget;
  signal: AbortSignal | undefined;
}): Promise<estypes.UpdateByQueryResponse> => {
  return KibanaServices.get().http.fetch<estypes.UpdateByQueryResponse>(
    DETECTION_ENGINE_ALERT_ASSIGNEES_URL,
    {
      method: 'POST',
      version: '2023-10-31',
      body: JSON.stringify(buildSetAlertAssigneesBody(assignees, target)),
      signal,
    }
  );
};
