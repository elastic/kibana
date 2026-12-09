/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { firstValueFrom } from 'rxjs';
import type { FeatureFlagsStart, KibanaRequest, Logger } from '@kbn/core/server';
import type { AgentBuilderPluginStart } from '@kbn/agent-builder-server';
import type { AgenticInvestigationsPluginStart } from '@kbn/agentic-investigations-plugin/server';
import type { InferenceServerStart } from '@kbn/inference-plugin/server';
import { resolveNightshiftModel } from '@kbn/nightshift-ai';
import type { ProposalsPluginStart } from '@kbn/proposals-plugin/server';
import { NIGHTSHIFT_ENABLED_FLAG } from '@kbn/nightshift-shared';
import type { SpacesPluginStart } from '@kbn/spaces-plugin/server';
import type { WorkflowsServerPluginSetup } from '@kbn/workflows-management-plugin/server';
import type { WorkflowsExtensionsServerPluginStart } from '@kbn/workflows-extensions/server';
import { getNightshiftBoundInvestigationWorkflowId } from '@kbn/workflows/managed';
import { DEFAULT_SPACE_ID } from '@kbn/core-spaces-common';
import { isEntryPointReady } from './lib/service_account/constants';

export interface InvestigationInfrastructureAvailabilityDependencies {
  request: KibanaRequest;
  featureFlags: FeatureFlagsStart;
  agentBuilder?: AgentBuilderPluginStart;
  /** Investigations are stored as agentic investigations, so they need the plugin. */
  agenticInvestigations?: AgenticInvestigationsPluginStart;
  /** The investigation agent proposes actions with the proposals plugin's tool. */
  proposals?: ProposalsPluginStart;
  inference?: InferenceServerStart;
  logger: Logger;
  spaceId?: string;
  spaces?: SpacesPluginStart;
  workflowsExtensions?: WorkflowsExtensionsServerPluginStart;
  workflowsManagement?: WorkflowsServerPluginSetup;
  /** `xpack.security.serviceAccounts.enabled`; investigations only run as the service account. */
  isServiceAccountExecutionEnabled?: () => boolean;
}

export type InvestigationInfrastructureIssue =
  | { kind: 'flagOff' }
  | { kind: 'missingPlugin'; plugin: string }
  | { kind: 'serviceAccountsDisabled' }
  | { kind: 'entryPointNotReady' };

export const getInvestigationInfrastructureIssue = async ({
  request,
  featureFlags,
  agentBuilder,
  agenticInvestigations,
  proposals,
  inference,
  logger,
  spaceId,
  spaces,
  workflowsExtensions,
  workflowsManagement,
  isServiceAccountExecutionEnabled,
}: InvestigationInfrastructureAvailabilityDependencies): Promise<
  InvestigationInfrastructureIssue | undefined
> => {
  const isFlagEnabled = await firstValueFrom(
    featureFlags.getBooleanValue$(NIGHTSHIFT_ENABLED_FLAG, false)
  );
  if (!isFlagEnabled) {
    return { kind: 'flagOff' };
  }

  const missing = Object.entries({
    agentBuilder,
    agenticInvestigations,
    proposals,
    inference,
    workflowsExtensions,
    workflowsManagement,
  }).find(([, plugin]) => !plugin);
  if (missing || !workflowsManagement) {
    return { kind: 'missingPlugin', plugin: missing?.[0] ?? 'workflowsManagement' };
  }

  // Investigations run only as the Nightshift service account, through the workflow an admin
  // binds per space. Without it the space cannot run investigations at all.
  if (!isServiceAccountExecutionEnabled?.()) {
    return { kind: 'serviceAccountsDisabled' };
  }

  try {
    const resolvedSpaceId =
      spaceId ?? spaces?.spacesService.getSpaceId(request) ?? DEFAULT_SPACE_ID;
    const workflow = await workflowsManagement.management
      .getClient(request)
      .getWorkflow(getNightshiftBoundInvestigationWorkflowId(resolvedSpaceId), resolvedSpaceId);

    return isEntryPointReady(workflow) ? undefined : { kind: 'entryPointNotReady' };
  } catch (error) {
    logger.warn(`Failed to check investigation infrastructure availability: ${String(error)}`);
    return { kind: 'entryPointNotReady' };
  }
};

export const isInvestigationInfrastructureAvailable = async (
  dependencies: InvestigationInfrastructureAvailabilityDependencies
): Promise<boolean> => (await getInvestigationInfrastructureIssue(dependencies)) === undefined;

export const isInvestigationRunAvailable = async ({
  connectorId,
  ...dependencies
}: InvestigationInfrastructureAvailabilityDependencies & {
  connectorId?: string;
}): Promise<boolean> => {
  if (!(await isInvestigationInfrastructureAvailable(dependencies))) {
    return false;
  }

  const { inference, request, logger } = dependencies;
  if (!inference) {
    return false;
  }

  try {
    await resolveNightshiftModel({
      step: 'investigation',
      requestedId: connectorId,
      validateConnector: async (id) => ({
        connectorId: (await inference.getConnectorById(id, request)).connectorId,
      }),
      // Availability reports whether the model resolves. The restriction is checked on start so
      // a blocked model remains visible and produces the setting-specific error.
      getModelRestriction: async () => ({ defaultOnly: false }),
    });
    return true;
  } catch (error) {
    logger.warn(`Failed to check investigation model availability: ${String(error)}`);
    return false;
  }
};
