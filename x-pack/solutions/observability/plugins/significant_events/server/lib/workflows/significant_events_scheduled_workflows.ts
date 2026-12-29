/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { KibanaRequest, Logger } from '@kbn/core/server';
import { NonTerminalExecutionStatuses } from '@kbn/workflows';
import {
  SIGNIFICANT_EVENTS_SCHEDULED_DETECTION_WORKFLOW_ID,
  SIGNIFICANT_EVENTS_SCHEDULED_REVIEW_WORKFLOW_ID,
} from '@kbn/workflows/managed';
import type { PluginScopedManagedWorkflowsApi } from '@kbn/workflows/server/types';
import type { WorkflowsServerPluginSetup } from '@kbn/workflows-management-plugin/server';
import { NIGHTSHIFT_UNSUPPORTED_SPACE_MESSAGE } from '@kbn/nightshift-shared';
import { nightshiftSpaceGate } from '../assert_nightshift_space';
import { SCHEDULED_DISCOVERY_WORKFLOW_IDS } from '../maintenance/managed_workflow_targets';
import { pollUntil } from './poll_until';

const RUNNING_EXECUTIONS_PAGE_SIZE = 1000;

export interface SignificantEventsScheduledWorkflowsConfig {
  detectionIntervalMinutes: number;
  detectionBucketIntervalMinutes: number;
  detectionLookbackMinutes: number;
  targetCoverageMinutes: number;
  reviewIntervalMinutes: number;
  discoveryBatchSize: number;
  maxReviewPasses: number;
  flakyRuleDetectionThreshold: number;
  flakyRuleProbeAfterMinutes: number;
  flakyRuleExemptSeverityScore: number;
}

export interface SignificantEventsScheduledWorkflowsService {
  /**
   * Reconciles scheduled Significant Events workflows for one Kibana space.
   *
   * - Enabling installs or updates the two per-space managed workflows, then
   *   enables them so Task Manager schedules their triggers.
   * - Updating while enabled re-renders the managed workflow templates with the
   *   new cadence and batch values, preserving enablement.
   * - Disabling disables both workflows, cancels non-terminal scheduled
   *   wrapper executions in that space, and uninstalls the per-space dynamic
   *   workflow instances. `skipExecutionDrain` only disables scheduling, so a
   *   source delete is not blocked on in-flight runs and does not force-delete
   *   a workflow that still has one.
   */
  ensureWorkflow(params: {
    enabled: boolean;
    request: KibanaRequest;
    spaceId: string;
    config: SignificantEventsScheduledWorkflowsConfig;
    skipExecutionDrain?: boolean;
  }): Promise<void>;
  /**
   * Disables both per-space workflows, cancels their running executions and uninstalls them,
   * as `ensureWorkflow` does when disabling. Used to purge Discovery from a space; temporary.
   */
  uninstall(params: { request: KibanaRequest; spaceId: string }): Promise<void>;
}

export const createSignificantEventsScheduledWorkflowsService = ({
  logger,
  managementApi,
  getManagedWorkflowsClient,
}: {
  logger: Logger;
  managementApi: WorkflowsServerPluginSetup['management'];
  getManagedWorkflowsClient: () => Promise<PluginScopedManagedWorkflowsApi>;
}): SignificantEventsScheduledWorkflowsService => {
  const log = logger.get('significant-events-scheduled-workflows');

  // Managed workflow document ids are global at the storage layer (the document
  // carries a `spaceId` field for filtering, but the id itself is not namespaced
  // by space). Installing the same managed workflow in more than one space would
  // therefore collide on a single shared document and fail with an OCC
  // "updated concurrently" error. Disambiguate per space with `workflowIdSuffix`
  // so each space gets its own `${managedWorkflowId}-${spaceId}` document, and
  // reference that same id for every enable/execution operation below.
  const getWorkflowDocumentId = (managedWorkflowId: string, spaceId: string) =>
    `${managedWorkflowId}-${spaceId}`;

  const getNonTerminalExecutions = async ({
    documentId,
    spaceId,
    request,
  }: {
    documentId: string;
    spaceId: string;
    request: KibanaRequest;
  }) => {
    const { results, total } = await managementApi.getClient(request).getWorkflowExecutions(
      {
        workflowId: documentId,
        statuses: [...NonTerminalExecutionStatuses],
        size: RUNNING_EXECUTIONS_PAGE_SIZE,
      },
      spaceId
    );
    return { results, total };
  };

  const cancelAndAwaitTermination = async ({
    documentId,
    spaceId,
    request,
  }: {
    documentId: string;
    spaceId: string;
    request: KibanaRequest;
  }) => {
    const { results } = await getNonTerminalExecutions({ documentId, spaceId, request });
    if (results.length === 0) {
      return;
    }

    await Promise.all(
      results.map((result) => managementApi.cancelWorkflowExecution(result.id, spaceId, request))
    );

    log.debug(
      () =>
        `Requested cancellation for ${results.length} running scheduled Significant Events execution(s)`
    );

    await pollUntil(
      () => getNonTerminalExecutions({ documentId, spaceId, request }),
      ({ total }) => total === 0
    );
  };

  const installOrUpdate = async ({
    client,
    spaceId,
    config,
  }: {
    client: PluginScopedManagedWorkflowsApi;
    spaceId: string;
    config: SignificantEventsScheduledWorkflowsConfig;
  }) => {
    await Promise.all([
      client.install(SIGNIFICANT_EVENTS_SCHEDULED_DETECTION_WORKFLOW_ID, {
        spaceId,
        workflowIdSuffix: spaceId,
        values: {
          detectionIntervalMinutes: config.detectionIntervalMinutes,
          detectionBucketIntervalMinutes: config.detectionBucketIntervalMinutes,
          detectionLookbackMinutes: config.detectionLookbackMinutes,
          targetCoverageMinutes: config.targetCoverageMinutes,
        },
      }),
      client.install(SIGNIFICANT_EVENTS_SCHEDULED_REVIEW_WORKFLOW_ID, {
        spaceId,
        workflowIdSuffix: spaceId,
        values: {
          reviewIntervalMinutes: config.reviewIntervalMinutes,
          discoveryBatchSize: config.discoveryBatchSize,
          maxReviewPasses: config.maxReviewPasses,
          flakyRuleDetectionThreshold: config.flakyRuleDetectionThreshold,
          flakyRuleProbeAfterMinutes: config.flakyRuleProbeAfterMinutes,
          flakyRuleExemptSeverityScore: config.flakyRuleExemptSeverityScore,
        },
      }),
    ]);
  };

  const setManagedEnabled = async ({
    documentId,
    enabled,
    request,
    spaceId,
  }: {
    documentId: string;
    enabled: boolean;
    request: KibanaRequest;
    spaceId: string;
  }) => {
    const existing = await managementApi.getClient(request).getWorkflow(documentId, spaceId);

    if (!existing) {
      if (enabled) {
        throw new Error(`Managed scheduled Significant Events workflow ${documentId} is missing`);
      }
      return;
    }

    if ((existing.enabled ?? false) === enabled) {
      return;
    }

    await managementApi.updateWorkflow(documentId, { enabled }, spaceId, request);
  };

  const setAllEnabled = async ({
    enabled,
    request,
    spaceId,
  }: {
    enabled: boolean;
    request: KibanaRequest;
    spaceId: string;
  }) => {
    await Promise.all(
      SCHEDULED_DISCOVERY_WORKFLOW_IDS.map((workflowId) =>
        setManagedEnabled({
          documentId: getWorkflowDocumentId(workflowId, spaceId),
          enabled,
          request,
          spaceId,
        })
      )
    );
  };

  const cancelRunningScheduledExecutions = async ({
    request,
    spaceId,
  }: {
    request: KibanaRequest;
    spaceId: string;
  }) => {
    await Promise.all(
      SCHEDULED_DISCOVERY_WORKFLOW_IDS.map((workflowId) =>
        cancelAndAwaitTermination({
          documentId: getWorkflowDocumentId(workflowId, spaceId),
          spaceId,
          request,
        }).catch((err) =>
          log.warn(`Failed to cancel running scheduled Significant Events executions: ${err}`)
        )
      )
    );
  };

  const uninstallScheduledWorkflows = async ({
    client,
    spaceId,
  }: {
    client: PluginScopedManagedWorkflowsApi;
    spaceId: string;
  }) => {
    await Promise.all([
      client.uninstall(SIGNIFICANT_EVENTS_SCHEDULED_DETECTION_WORKFLOW_ID, {
        spaceId,
        workflowIdSuffix: spaceId,
      }),
      client.uninstall(SIGNIFICANT_EVENTS_SCHEDULED_REVIEW_WORKFLOW_ID, {
        spaceId,
        workflowIdSuffix: spaceId,
      }),
    ]);
  };

  const uninstall = async ({ request, spaceId }: { request: KibanaRequest; spaceId: string }) => {
    await setAllEnabled({ enabled: false, request, spaceId });
    await cancelRunningScheduledExecutions({ request, spaceId });
    const client = await getManagedWorkflowsClient();
    await uninstallScheduledWorkflows({ client, spaceId });
  };

  return {
    uninstall,
    async ensureWorkflow({ enabled, request, spaceId, config, skipExecutionDrain = false }) {
      // Installing enabled workflows binds work to a space, so it is refused in a space
      // Nightshift does not run in. Disabling stays allowed everywhere, so a space set up on an earlier build
      // can still be taken down.
      if (enabled && !(await nightshiftSpaceGate.isSupportedSpace(spaceId))) {
        log.warn(
          `Not installing the scheduled Significant Events discovery workflows in space ${spaceId}: ${NIGHTSHIFT_UNSUPPORTED_SPACE_MESSAGE}`
        );
        return;
      }

      if (enabled) {
        const client = await getManagedWorkflowsClient();
        await installOrUpdate({ client, spaceId, config });
        await setAllEnabled({ enabled: true, request, spaceId });
        log.info(`Enabled scheduled Significant Events discovery workflows in space ${spaceId}`);
        return;
      }

      // Stop scheduling new runs. Leave the documents in place when a source delete
      // must not wait on in-flight work: uninstall force-deletes them and fails
      // while an execution is still running.
      if (skipExecutionDrain) {
        await setAllEnabled({ enabled: false, request, spaceId });
        log.info(
          `Disabled scheduled Significant Events discovery workflow scheduling in space ${spaceId}`
        );
        return;
      }

      await uninstall({ request, spaceId });
      log.info(
        `Disabled and uninstalled scheduled Significant Events discovery workflows in space ${spaceId}`
      );
    },
  };
};
