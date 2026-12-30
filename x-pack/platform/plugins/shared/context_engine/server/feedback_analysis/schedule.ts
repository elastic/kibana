/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { KibanaRequest, Logger } from '@kbn/core/server';
import { CONTEXT_ENGINE_FEEDBACK_ANALYSIS_WORKFLOW_ID } from '@kbn/workflows/managed';
import type { PluginScopedManagedWorkflowsApi } from '@kbn/workflows/server/types';
import {
  DEFAULT_FEEDBACK_ANALYSIS_INTERVAL,
  MIN_FEEDBACK_ANALYSIS_INTERVAL_MINUTES,
} from '../../common/constants';
import type { AiIndexFeedbackAnalysis } from '../../common/http_api/ai_indices';
import { sameInterval } from '../../common/run_settings_model';
import { parseIntervalMinutes } from '../../common/validation';
import { managedWorkflowIdSuffixFor } from '../utils/managed_workflow_suffix';

/**
 * The workflows management calls this plugin makes, declared structurally rather than imported:
 * workflows management reaches back here through Agent Builder, so depending on its contract would
 * close a project reference cycle. Only the fields that are read are named.
 */
export interface WorkflowEnablementApi {
  updateWorkflow(
    workflowId: string,
    workflow: { enabled?: boolean; yaml?: string },
    spaceId: string,
    request: KibanaRequest
  ): Promise<unknown>;
  getWorkflow(
    workflowId: string,
    spaceId: string,
    request: KibanaRequest
  ): Promise<{
    yaml: string;
    enabled?: boolean;
    valid?: boolean;
    managed?: boolean;
    name?: string;
    definition?: {
      tags?: string[];
      triggers?: Array<{ type: string; with?: { every?: string } }>;
    } | null;
  } | null>;
}

export interface ReconcileScheduleParams {
  aiIndexId: string;
  /** Space the AI index lives in; the managed workflow instance is installed into this space. */
  spaceId: string;
  /** Desired state; `undefined` means disabled. */
  feedbackAnalysis?: AiIndexFeedbackAnalysis;
  /**
   * The request that asked for this state. Enabling runs analysis on its behalf, because the
   * scheduled trigger executes under an API key minted from it.
   */
  request: KibanaRequest;
  /** Whether Run automations is off for the AI index: the workflow is then installed disabled. */
  paused?: boolean;
  /**
   * The configuration before the save that asked for this. An installed workflow keeps the
   * interval it runs at unless its interval intent changed since. Missing: it follows the intent.
   */
  previousFeedbackAnalysis?: AiIndexFeedbackAnalysis;
  /** `intent` sets the interval from the configuration; `preserve` (default) keeps an applied one. */
  mode?: 'intent' | 'preserve';
  /** Runs the workflow at this interval whatever the configuration says. */
  intervalOverride?: string;
}

export interface FeedbackAnalysisScheduleService {
  /**
   * Brings the managed workflow for one AI index in line with its configuration. An installed
   * workflow keeps its enabled flag. Resolves `true` when it installed the workflow new.
   */
  reconcile(params: ReconcileScheduleParams): Promise<{ installed: boolean }>;

  /** Tears the schedule down when the AI index it analyzes is deleted. */
  remove(params: { aiIndexId: string; spaceId: string }): Promise<void>;
}

/** The id of the feedback analysis workflow of an AI index. */
export const feedbackAnalysisWorkflowIdFor = (aiIndexId: string, spaceId: string): string =>
  `${CONTEXT_ENGINE_FEEDBACK_ANALYSIS_WORKFLOW_ID}-${managedWorkflowIdSuffixFor(
    aiIndexId,
    spaceId
  )}`;

export const createFeedbackAnalysisScheduleService = ({
  logger,
  getManagedWorkflowsClient,
  workflowsManagement,
}: {
  logger: Logger;
  getManagedWorkflowsClient: () => Promise<PluginScopedManagedWorkflowsApi>;
  /** Optional at the plugin boundary, so a deployment without it cannot schedule analysis. */
  workflowsManagement?: WorkflowEnablementApi;
}): FeedbackAnalysisScheduleService => {
  const log = logger.get('feedback_analysis_schedule');

  const workflowDocumentIdFor = feedbackAnalysisWorkflowIdFor;

  const intervalMinutesFor = (feedbackAnalysis: AiIndexFeedbackAnalysis): number => {
    const interval = feedbackAnalysis.schedule?.interval ?? DEFAULT_FEEDBACK_ANALYSIS_INTERVAL;
    return parseIntervalMinutes(interval) ?? MIN_FEEDBACK_ANALYSIS_INTERVAL_MINUTES;
  };

  const uninstall = async (aiIndexId: string, spaceId: string) => {
    const client = await getManagedWorkflowsClient();
    await client.uninstall(CONTEXT_ENGINE_FEEDBACK_ANALYSIS_WORKFLOW_ID, {
      spaceId,
      workflowIdSuffix: managedWorkflowIdSuffixFor(aiIndexId, spaceId),
    });
  };

  return {
    async reconcile({
      aiIndexId,
      spaceId,
      feedbackAnalysis,
      request,
      paused = false,
      previousFeedbackAnalysis,
      mode = 'preserve',
      intervalOverride,
    }) {
      if (!feedbackAnalysis?.enabled) {
        // Uninstalling drops the trigger task with the document, so disabling needs no request.
        await uninstall(aiIndexId, spaceId);
        log.debug(
          () =>
            `Removed feedback analysis schedule for AI index '${aiIndexId}' in space '${spaceId}'`
        );
        return { installed: false };
      }

      if (!workflowsManagement) {
        throw new Error(
          `Cannot schedule feedback analysis for AI index '${aiIndexId}': the workflows management plugin is not available to enable the workflow, and installing it alone would leave it unscheduled.`
        );
      }

      const client = await getManagedWorkflowsClient();
      const workflowId = workflowDocumentIdFor(aiIndexId, spaceId);
      const state = await client.getInstalledWorkflowState(workflowId, spaceId);
      const detail = state
        ? await workflowsManagement.getWorkflow(workflowId, spaceId, request)
        : null;
      const appliedMinutes = (state?.templateValues as { intervalMinutes?: number } | null)
        ?.intervalMinutes;
      const intentChanged =
        previousFeedbackAnalysis === undefined ||
        !sameInterval(
          previousFeedbackAnalysis.schedule?.interval ?? DEFAULT_FEEDBACK_ANALYSIS_INTERVAL,
          feedbackAnalysis.schedule?.interval ?? DEFAULT_FEEDBACK_ANALYSIS_INTERVAL
        );
      const intervalMinutes =
        intervalOverride !== undefined
          ? (parseIntervalMinutes(intervalOverride) ?? MIN_FEEDBACK_ANALYSIS_INTERVAL_MINUTES)
          : state && mode === 'preserve' && !intentChanged && appliedMinutes
            ? appliedMinutes
            : intervalMinutesFor(feedbackAnalysis);
      await client.install(CONTEXT_ENGINE_FEEDBACK_ANALYSIS_WORKFLOW_ID, {
        spaceId,
        workflowIdSuffix: managedWorkflowIdSuffixFor(aiIndexId, spaceId),
        values: {
          aiIndexId,
          intervalMinutes,
        },
      });

      // Installing writes the workflow document and stops there. Enabling is what puts the
      // scheduled trigger in front of Task Manager, under an API key minted from this request —
      // so this call, not the install above, is what makes analysis actually run. Re-enabling an
      // already-enabled instance re-mints that key, which is why every write of the configuration
      // reconciles: the schedule then follows whoever last saved it rather than expiring with the
      // account that first turned it on.
      // An invalid workflow is never enabled; one disabled outside this page stays disabled.
      const enabled = paused ? false : state ? (detail?.enabled ?? true) : true;
      if (detail?.valid !== false) {
        await workflowsManagement.updateWorkflow(workflowId, { enabled }, spaceId, request);
      }

      log.info(
        `Scheduled feedback analysis for AI index '${aiIndexId}' in space '${spaceId}' every ${intervalMinutes}m${
          enabled ? ', running as the user who enabled it' : ', disabled'
        }`
      );
      return { installed: !state };
    },

    async remove({ aiIndexId, spaceId }) {
      await uninstall(aiIndexId, spaceId);
      log.debug(
        () =>
          `Removed feedback analysis schedule for deleted AI index '${aiIndexId}' in space '${spaceId}'`
      );
    },
  };
};
