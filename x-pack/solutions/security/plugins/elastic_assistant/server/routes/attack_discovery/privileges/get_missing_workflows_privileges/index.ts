/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { KibanaRequest } from '@kbn/core/server';
import type { SecurityPluginStart } from '@kbn/security-plugin/server';
import type { AttackDiscoveryMissingFeaturePrivileges } from '@kbn/elastic-assistant-common';
import {
  WORKFLOWS_MANAGEMENT_FEATURE_ID,
  WorkflowsManagementOperationPrivileges,
} from '@kbn/workflows';

/**
 * The workflows operations Attack Discovery 2.0 requires, paired with the short privilege name
 * surfaced to callers (matching the `execute` naming used by the least-privilege route matrix).
 * The API actions each operation needs come from the shared `WorkflowsManagementOperationPrivileges`.
 */
const REQUIRED_WORKFLOWS_OPERATIONS = [
  { apiPrivileges: WorkflowsManagementOperationPrivileges.execute, privilege: 'execute' },
] as const;

export interface GetMissingWorkflowsPrivilegesParams {
  authz: SecurityPluginStart['authz'];
  request: KibanaRequest;
  spaceId: string;
}

/**
 * Reports which of the workflows privileges (`workflowsManagement:execute`) required by Attack
 * Discovery 2.0 the principal behind `request` is missing in `spaceId`. Returns an empty array
 * when all required workflows privileges are held, or a single
 * `AttackDiscoveryMissingFeaturePrivileges` entry (keyed by the workflows management feature id)
 * enumerating the missing privileges otherwise.
 */
export const getMissingWorkflowsPrivileges = async ({
  authz,
  request,
  spaceId,
}: GetMissingWorkflowsPrivilegesParams): Promise<AttackDiscoveryMissingFeaturePrivileges[]> => {
  const requiredOperations = REQUIRED_WORKFLOWS_OPERATIONS.map(({ apiPrivileges, privilege }) => ({
    kibanaActions: apiPrivileges.map((apiPrivilege) => authz.actions.api.get(apiPrivilege)),
    privilege,
  }));

  const { hasAllRequested, privileges } = await authz
    .checkPrivilegesWithRequest(request)
    .atSpace(spaceId, {
      kibana: requiredOperations.flatMap(({ kibanaActions }) => kibanaActions),
    });

  if (hasAllRequested) {
    return [];
  }

  const unauthorizedKibanaActions = new Set(
    privileges.kibana.filter(({ authorized }) => !authorized).map(({ privilege }) => privilege)
  );

  const missingPrivileges = requiredOperations
    .filter(({ kibanaActions }) =>
      kibanaActions.some((kibanaAction) => unauthorizedKibanaActions.has(kibanaAction))
    )
    .map(({ privilege }) => privilege);

  if (missingPrivileges.length === 0) {
    return [];
  }

  return [{ feature_id: WORKFLOWS_MANAGEMENT_FEATURE_ID, privileges: missingPrivileges }];
};
