/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { KibanaRequest } from '@kbn/core-http-server';
import type { SecurityPluginStart } from '@kbn/security-plugin-types-server';
import { WorkflowsManagementApiActions } from '@kbn/workflows';

export interface CheckWorkflowPrivilegeParams {
  security: SecurityPluginStart | undefined;
  request: KibanaRequest;
  spaceId: string;
}

/**
 * Checks that the caller holds all of the provided API privileges in the
 * current space.
 *
 * When the security plugin is disabled there is no privilege model to enforce,
 * so access is allowed (consistent with the rest of Agent Builder).
 */
const hasAllApiPrivileges = async ({
  security,
  request,
  spaceId,
  actions,
}: CheckWorkflowPrivilegeParams & {
  actions: string[];
}): Promise<boolean> => {
  if (!security) {
    return true;
  }

  const kibana = actions.map((action) => security.authz.actions.api.get(action));
  const { hasAllRequested } = await security.authz
    .checkPrivilegesWithRequest(request)
    .atSpace(spaceId, { kibana });

  return hasAllRequested;
};

/**
 * Verifies the caller holds the `workflowsManagement:read` privilege before a
 * workflow is referenced (e.g. wrapped in a tool or listed) through Agent Builder.
 */
export const hasWorkflowReadPrivilege = (params: CheckWorkflowPrivilegeParams): Promise<boolean> =>
  hasAllApiPrivileges({ ...params, actions: [WorkflowsManagementApiActions.read] });

/** Verifies the caller can read a managed workflow through Agent Builder. */
export const hasWorkflowReadManagedPrivilege = (
  params: CheckWorkflowPrivilegeParams
): Promise<boolean> =>
  hasAllApiPrivileges({ ...params, actions: [WorkflowsManagementApiActions.readManaged] });

/**
 * Verifies the caller holds the `workflowsManagement:readExecution` privilege
 * before workflow execution data is returned through Agent Builder.
 * Mirrors the privilege required by the Workflows execution HTTP routes.
 */
export const hasWorkflowExecutionReadPrivilege = (
  params: CheckWorkflowPrivilegeParams
): Promise<boolean> =>
  hasAllApiPrivileges({ ...params, actions: [WorkflowsManagementApiActions.readExecution] });

/** Verifies the caller can read managed workflow execution data through Agent Builder. */
export const hasWorkflowExecutionReadManagedPrivilege = (
  params: CheckWorkflowPrivilegeParams
): Promise<boolean> =>
  hasAllApiPrivileges({
    ...params,
    actions: [WorkflowsManagementApiActions.readManagedExecution],
  });

/**
 * Verifies the caller holds the `workflowsManagement:execute`
 * privileges before a workflow is executed through Agent Builder.
 * Mirrors the privileges required by the direct Workflows `.../run` HTTP route.
 */
export const hasWorkflowExecutePrivilege = (
  params: CheckWorkflowPrivilegeParams
): Promise<boolean> =>
  hasAllApiPrivileges({
    ...params,
    actions: [WorkflowsManagementApiActions.execute],
  });
