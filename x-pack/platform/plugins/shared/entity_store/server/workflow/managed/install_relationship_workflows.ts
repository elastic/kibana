/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import {
  ENTITY_RELATIONSHIPS_ACCESSES_AWS_CLOUDTRAIL_WORKFLOW_ID,
  ENTITY_RELATIONSHIPS_ACCESSES_CROWDSTRIKE_FDR_WORKFLOW_ID,
  ENTITY_RELATIONSHIPS_ACCESSES_ELASTIC_DEFEND_WORKFLOW_ID,
  ENTITY_RELATIONSHIPS_ACCESSES_SYSTEM_AUTH_WORKFLOW_ID,
  ENTITY_RELATIONSHIPS_ACCESSES_SYSTEM_SECURITY_WORKFLOW_ID,
  ENTITY_RELATIONSHIPS_ADMINISTERS_ACTIVE_DIRECTORY_WORKFLOW_ID,
  ENTITY_RELATIONSHIPS_COMMUNICATES_WITH_AWS_CLOUDTRAIL_WORKFLOW_ID,
  ENTITY_RELATIONSHIPS_COMMUNICATES_WITH_CROWDSTRIKE_FDR_WORKFLOW_ID,
  ENTITY_RELATIONSHIPS_COMMUNICATES_WITH_ELASTIC_DEFEND_WORKFLOW_ID,
  ENTITY_RELATIONSHIPS_COMMUNICATES_WITH_JAMF_PRO_WORKFLOW_ID,
  ENTITY_RELATIONSHIPS_COMMUNICATES_WITH_SYSTEM_AUTH_WORKFLOW_ID,
  ENTITY_RELATIONSHIPS_COMMUNICATES_WITH_SYSTEM_SECURITY_WORKFLOW_ID,
  ENTITY_RELATIONSHIPS_OWNS_ENTRA_ID_WORKFLOW_ID,
  ENTITY_RELATIONSHIPS_OWNS_OKTA_WORKFLOW_ID,
  ENTITY_RELATIONSHIPS_SUPERVISES_ENTRA_ID_WORKFLOW_ID,
  ENTITY_RELATIONSHIPS_SUPERVISES_GOOGLE_WORKSPACE_WORKFLOW_ID,
  ENTITY_RELATIONSHIPS_SUPERVISES_OKTA_WORKFLOW_ID,
  ENTITY_RELATIONSHIPS_SUPERVISES_SAILPOINT_WORKFLOW_ID,
  ENTITY_RELATIONSHIPS_SUPERVISES_WORKDAY_WORKFLOW_ID,
} from '@kbn/workflows/managed';
import type { ManagedWorkflowStatus, WorkflowsClient } from '@kbn/workflows/server';
import type { WorkflowsExtensionsServerPluginStart } from '@kbn/workflows-extensions/server';
import { PLUGIN_ID } from '../../../common';

export type EntityStoreManagedWorkflowsClient = Awaited<
  ReturnType<WorkflowsExtensionsServerPluginStart['initManagedWorkflowsClient']>
>;

/** One workflow per relationship maintainer and integration pair. */
export const ENTITY_RELATIONSHIP_WORKFLOW_IDS = [
  ENTITY_RELATIONSHIPS_ACCESSES_AWS_CLOUDTRAIL_WORKFLOW_ID,
  ENTITY_RELATIONSHIPS_ACCESSES_CROWDSTRIKE_FDR_WORKFLOW_ID,
  ENTITY_RELATIONSHIPS_ACCESSES_ELASTIC_DEFEND_WORKFLOW_ID,
  ENTITY_RELATIONSHIPS_ACCESSES_SYSTEM_AUTH_WORKFLOW_ID,
  ENTITY_RELATIONSHIPS_ACCESSES_SYSTEM_SECURITY_WORKFLOW_ID,
  ENTITY_RELATIONSHIPS_ADMINISTERS_ACTIVE_DIRECTORY_WORKFLOW_ID,
  ENTITY_RELATIONSHIPS_COMMUNICATES_WITH_AWS_CLOUDTRAIL_WORKFLOW_ID,
  ENTITY_RELATIONSHIPS_COMMUNICATES_WITH_CROWDSTRIKE_FDR_WORKFLOW_ID,
  ENTITY_RELATIONSHIPS_COMMUNICATES_WITH_ELASTIC_DEFEND_WORKFLOW_ID,
  ENTITY_RELATIONSHIPS_COMMUNICATES_WITH_JAMF_PRO_WORKFLOW_ID,
  ENTITY_RELATIONSHIPS_COMMUNICATES_WITH_SYSTEM_AUTH_WORKFLOW_ID,
  ENTITY_RELATIONSHIPS_COMMUNICATES_WITH_SYSTEM_SECURITY_WORKFLOW_ID,
  ENTITY_RELATIONSHIPS_OWNS_ENTRA_ID_WORKFLOW_ID,
  ENTITY_RELATIONSHIPS_OWNS_OKTA_WORKFLOW_ID,
  ENTITY_RELATIONSHIPS_SUPERVISES_ENTRA_ID_WORKFLOW_ID,
  ENTITY_RELATIONSHIPS_SUPERVISES_GOOGLE_WORKSPACE_WORKFLOW_ID,
  ENTITY_RELATIONSHIPS_SUPERVISES_OKTA_WORKFLOW_ID,
  ENTITY_RELATIONSHIPS_SUPERVISES_SAILPOINT_WORKFLOW_ID,
  ENTITY_RELATIONSHIPS_SUPERVISES_WORKDAY_WORKFLOW_ID,
] as const;

export interface InstalledRelationshipWorkflow {
  definition_id: string;
  workflow_id: string;
  status: ManagedWorkflowStatus;
  /** The account the stored workflow runs as, or `null` when the workflow is not installed. */
  service_account_id: string | null;
}

/**
 * Installs the entity relationship workflows of a space, bound to the maintainers service
 * account, and reports the state each is left in.
 */
export const installRelationshipWorkflows = async ({
  workflowsClient,
  managedWorkflowsClient,
  spaceId,
  serviceAccountId,
}: {
  /** The client of the caller's request: binding a workflow to an account needs a user. */
  workflowsClient: Pick<WorkflowsClient, 'managedWorkflows'>;
  managedWorkflowsClient: Pick<
    EntityStoreManagedWorkflowsClient,
    'getWorkflowStatus' | 'getInstalledWorkflowState'
  >;
  spaceId: string;
  serviceAccountId: string;
}): Promise<InstalledRelationshipWorkflow[]> => {
  // A workflow document id is unique across spaces, so each space gets its own.
  const options = { spaceId, workflowIdSuffix: spaceId };
  const installed: InstalledRelationshipWorkflow[] = [];
  for (const definitionId of ENTITY_RELATIONSHIP_WORKFLOW_IDS) {
    await workflowsClient.managedWorkflows.install(PLUGIN_ID, definitionId, {
      ...options,
      values: { serviceAccountId },
    });
    // An install can resolve without writing, so the stored state is what gets reported,
    // including the account: a workflow left as it was may still run as another one.
    const { status, workflowId } = await managedWorkflowsClient.getWorkflowStatus(
      definitionId,
      options
    );
    const state = await managedWorkflowsClient.getInstalledWorkflowState(workflowId, spaceId);
    const storedAccountId = state?.templateValues?.serviceAccountId;
    installed.push({
      definition_id: definitionId,
      workflow_id: workflowId,
      status,
      service_account_id: typeof storedAccountId === 'string' ? storedAccountId : null,
    });
  }
  return installed;
};
