/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { KibanaRequest, Logger } from '@kbn/core/server';
import { NIGHTSHIFT_INVESTIGATION_FAILURE_SWEEP_WORKFLOW_ID } from '@kbn/workflows/managed';
import type { PluginScopedManagedWorkflowsApi } from '@kbn/workflows/server/types';
import type { GetWorkflowsManagement } from '../../routes/types';

interface FailureSweepDeps {
  getWorkflowsManagement: GetWorkflowsManagement;
  getManagedWorkflowsClient: () => Promise<PluginScopedManagedWorkflowsApi>;
}

type WorkflowsManagementApi = NonNullable<ReturnType<GetWorkflowsManagement>>['management'];

const installIfMissing = async (
  management: WorkflowsManagementApi,
  getManagedWorkflowsClient: FailureSweepDeps['getManagedWorkflowsClient'],
  request: KibanaRequest,
  spaceId: string
): Promise<{ workflowId: string; enabled: boolean }> => {
  const workflowId = `${NIGHTSHIFT_INVESTIGATION_FAILURE_SWEEP_WORKFLOW_ID}-${spaceId}`;
  let workflow = await management.getClient(request).getWorkflow(workflowId, spaceId);
  if (!workflow) {
    const client = await getManagedWorkflowsClient();
    await client.install(NIGHTSHIFT_INVESTIGATION_FAILURE_SWEEP_WORKFLOW_ID, {
      spaceId,
      workflowIdSuffix: spaceId,
    });
    workflow = await management.getClient(request).getWorkflow(workflowId, spaceId);
  }
  if (!workflow) throw new Error('Managed failure sweep was not installed');
  return { workflowId, enabled: workflow.enabled };
};

const toMessage = (error: unknown): string =>
  error instanceof Error ? error.message : String(error);

/**
 * Workflows persists `enabled: true` before it creates the schedule, so a failed schedule is rolled
 * back; otherwise the sweep reads as enabled and is never scheduled again.
 */
const enableWithRollback = async (
  management: WorkflowsManagementApi,
  workflowId: string,
  request: KibanaRequest,
  spaceId: string
): Promise<void> => {
  try {
    await management.updateWorkflow(workflowId, { enabled: true }, spaceId, request);
  } catch (error) {
    try {
      await management.updateWorkflow(workflowId, { enabled: false }, spaceId, request);
    } catch (rollbackError) {
      throw new Error(
        `${toMessage(error)}; rollback to disabled also failed: ${toMessage(rollbackError)}`
      );
    }
    throw error;
  }
};

/** Best-effort installs and schedules a sweep under the enabling caller's authorized identity. */
export const createEnsureFailureSweep =
  ({
    getWorkflowsManagement,
    getManagedWorkflowsClient,
    logger,
  }: FailureSweepDeps & { logger: Pick<Logger, 'warn'> }) =>
  async (request: KibanaRequest, spaceId: string): Promise<void> => {
    try {
      const management = getWorkflowsManagement()?.management;
      if (!management) return;
      const { workflowId, enabled } = await installIfMissing(
        management,
        getManagedWorkflowsClient,
        request,
        spaceId
      );
      if (!enabled) await enableWithRollback(management, workflowId, request, spaceId);
    } catch (error) {
      logger.warn(
        `Could not enable investigation failure sweep in space ${spaceId}: ${toMessage(error)}`
      );
    }
  };

/**
 * Installs a missing sweep, then schedules it as the caller. Saving an enabled sweep recreates a
 * missing schedule or refreshes its credentials in place, so a failed repair leaves an existing
 * schedule as it was instead of turning the sweep off. Throws on any failure.
 */
export const createRepairFailureSweep =
  ({ getWorkflowsManagement, getManagedWorkflowsClient }: FailureSweepDeps) =>
  async (request: KibanaRequest, spaceId: string): Promise<void> => {
    const management = getWorkflowsManagement()?.management;
    if (!management) throw new Error('Workflows management is unavailable');
    const { workflowId, enabled } = await installIfMissing(
      management,
      getManagedWorkflowsClient,
      request,
      spaceId
    );
    if (enabled) {
      await management.updateWorkflow(workflowId, { enabled: true }, spaceId, request);
      return;
    }
    await enableWithRollback(management, workflowId, request, spaceId);
  };
