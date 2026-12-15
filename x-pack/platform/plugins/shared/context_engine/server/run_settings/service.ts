/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { KibanaRequest, Logger } from '@kbn/core/server';
import type { PluginScopedManagedWorkflowsApi } from '@kbn/workflows/server/types';
import { isMap, isSeq, parseDocument } from 'yaml';
import { isDreamingConfigured } from '../../common/dreaming';
import type { AiIndexItem } from '../../common/http_api/ai_indices';
import type {
  DryRunRunSettingsResponse,
  PutRunSettingsRequest,
  PutRunSettingsResponse,
  RunSettingsResponse,
} from '../../common/http_api/run_settings';
import {
  TIER_PRESETS,
  minutesToInterval,
  sameInterval,
  tidyIntervalText,
  type AiIndexRunAutomations,
  type BudgetTier,
  type OverwriteRow,
} from '../../common/run_settings_model';
import { parseIntervalMinutes, validateDreamingInterval } from '../../common/validation';
import type { AiIndexService } from '../ai_indices/service';
import type { DreamingScheduleService, DreamingWorkflowsApi } from '../dreaming/schedule';
import {
  feedbackAnalysisWorkflowIdFor,
  type FeedbackAnalysisScheduleService,
} from '../feedback_analysis/schedule';
import { buildRunSettings, mixedLearnEveryText } from './build_run_settings';
import { RunSettingsValidationError, RunSettingsWorkflowNotFoundError } from './errors';
import { managedKindOfWorkflowId } from './managed_automations';
import type { RecordCreatedWhilePaused } from './paused_snapshot';
import {
  assertFeedbackWindowCovers,
  overwritesOf,
  planRunSettings,
  tierBlockedReason,
  type RunSettingsPlan,
} from './translate';
import {
  observeWorkflows,
  restrictObservations,
  type WorkflowObservation,
  type WorkflowsAccess,
} from './workflow_state';

interface CallParams {
  aiIndexId: string;
  spaceId: string;
  request: KibanaRequest;
  /** What the caller may read of the workflows. Missing: everything. */
  access?: WorkflowsAccess;
}

export interface RunSettingsService {
  get(params: CallParams & { memoryEnabled: boolean }): Promise<RunSettingsResponse>;
  /** Writes the intent, then applies it to the workflows. */
  put(
    params: CallParams & { body: PutRunSettingsRequest; memoryEnabled: boolean }
  ): Promise<PutRunSettingsResponse>;
  /** The settings a budget tier would overwrite, changing nothing. */
  dryRun(
    params: CallParams & { body: PutRunSettingsRequest; memoryEnabled: boolean }
  ): Promise<DryRunRunSettingsResponse>;
  /**
   * Turns Run automations off: records who paused and when, snapshots which automations were on,
   * and disables them. Nothing is uninstalled. Pausing a paused AI index disables what is still on.
   */
  pause(
    params: CallParams & { userName: string; memoryEnabled: boolean }
  ): Promise<PutRunSettingsResponse>;
  /**
   * Turns Run automations on and restores each automation to the state the snapshot holds. On an
   * AI index that is not paused it enables every automation disabled outside this page ("Resume
   * all"). Automations run as the caller afterwards.
   */
  resume(
    params: CallParams & { userName: string; memoryEnabled: boolean }
  ): Promise<PutRunSettingsResponse>;
  /** Changes the interval one automation runs at. Never changes the budget's intent. */
  setWorkflowSchedule(
    params: CallParams & { workflowId: string; interval: string; memoryEnabled: boolean }
  ): Promise<RunSettingsResponse>;
}

export interface RunSettingsServiceDeps {
  logger: Logger;
  getAiIndexService: () => AiIndexService;
  getDreamingScheduleService: () => DreamingScheduleService;
  getFeedbackAnalysisScheduleService: () => FeedbackAnalysisScheduleService;
  getManagedWorkflowsClient: () => Promise<PluginScopedManagedWorkflowsApi>;
  getWorkflowsManagement: () => Promise<DreamingWorkflowsApi | undefined>;
  recordCreatedWhilePaused: RecordCreatedWhilePaused;
}

/** Sets the interval of the scheduled trigger of a workflow's YAML, or `undefined` when it has none. */
const withScheduledInterval = (yaml: string, interval: string): string | undefined => {
  const document = parseDocument(yaml);
  const triggers = document.get('triggers');
  if (!isSeq(triggers)) {
    return undefined;
  }
  for (const trigger of triggers.items) {
    if (!isMap(trigger) || trigger.get('type') !== 'scheduled') {
      continue;
    }
    const options = trigger.get('with');
    if (isMap(options) && options.has('every')) {
      options.set('every', interval);
      return document.toString();
    }
  }
  return undefined;
};

/**
 * The settings of an automation that was changed from its row, which the document does not hold:
 * the intent still says the tier's interval while the installed workflow runs at another. A tier
 * would replace that interval, so it is listed like any other change.
 */
const editedRowOverwrites = (
  aiIndex: AiIndexItem,
  tier: BudgetTier,
  observations: readonly WorkflowObservation[],
  listed: readonly OverwriteRow[]
): OverwriteRow[] => {
  if (!isDreamingConfigured(aiIndex.dreaming) && aiIndex.feedback_analysis?.enabled !== true) {
    return [];
  }
  const preset = TIER_PRESETS[tier];
  const rows: OverwriteRow[] = [];
  const add = (row: OverwriteRow) => {
    if (
      !listed.some(({ knob }) => knob === row.knob) &&
      !rows.some(({ knob }) => knob === row.knob)
    ) {
      rows.push(row);
    }
  };
  for (const { kind, owner, valid, intervalMinutes } of observations) {
    if (kind === undefined || owner !== 'managed' || !valid || intervalMinutes === undefined) {
      continue;
    }
    const interval = minutesToInterval(intervalMinutes);
    if (kind === 'feedback_analysis') {
      if (!sameInterval(interval, preset.analyzeFeedbackEvery)) {
        add({ knob: 'analyze_feedback_every', now: interval, after: preset.analyzeFeedbackEvery });
      }
    } else if (kind === 'tidy_up') {
      if (preset.tidyUp.enabled && !sameInterval(interval, preset.tidyUp.every)) {
        add({
          knob: 'tidy_up',
          now: tidyIntervalText(interval),
          after: tidyIntervalText(preset.tidyUp.every),
        });
      }
    } else if (!sameInterval(interval, preset.learnEvery)) {
      add({ knob: 'learn_every', now: interval, after: preset.learnEvery });
    }
  }
  return rows;
};

const withoutResume = ({
  resumed_at: _resumedAt,
  resumed_by: _resumedBy,
  ...rest
}: AiIndexRunAutomations = {}): AiIndexRunAutomations => rest;

export const createRunSettingsService = ({
  logger,
  getAiIndexService,
  getDreamingScheduleService,
  getFeedbackAnalysisScheduleService,
  getManagedWorkflowsClient,
  getWorkflowsManagement,
  recordCreatedWhilePaused,
}: RunSettingsServiceDeps): RunSettingsService => {
  const log = logger.get('run_settings');

  const observe = async (
    aiIndex: AiIndexItem,
    spaceId: string,
    request: KibanaRequest
  ): Promise<WorkflowObservation[]> =>
    observeWorkflows({
      aiIndex,
      spaceId,
      request,
      client: await getManagedWorkflowsClient(),
      workflowsManagement: await getWorkflowsManagement(),
    });

  const read = async ({
    aiIndexId,
    spaceId,
    request,
    memoryEnabled,
    access,
  }: CallParams & { memoryEnabled: boolean }) => {
    const aiIndex = await getAiIndexService().get(aiIndexId, spaceId);
    const observations = await observe(aiIndex, spaceId, request);
    // What the server decides from is everything; what the caller may read only shapes the response.
    const visible = restrictObservations(observations, access, {
      paused: aiIndex.run_automations?.paused === true,
    });
    return {
      aiIndex,
      observations,
      response: buildRunSettings({ aiIndex, observations: visible, memoryEnabled }),
    };
  };

  /** Applies what an AI index's document says to its workflows; failures come back as warnings. */
  const applyToWorkflows = async ({
    before,
    after,
    spaceId,
    request,
    mode,
    intervalOverrides,
    memoryEnabled,
  }: {
    before: AiIndexItem;
    after: AiIndexItem;
    spaceId: string;
    request: KibanaRequest;
    mode: RunSettingsPlan['mode'];
    intervalOverrides: RunSettingsPlan['intervalOverrides'];
    memoryEnabled: boolean;
  }): Promise<string[]> => {
    const warnings: string[] = [];
    const created: string[] = [];
    const describe = (error: unknown) => (error instanceof Error ? error.message : String(error));

    if (
      memoryEnabled &&
      (isDreamingConfigured(after.dreaming) || isDreamingConfigured(before.dreaming))
    ) {
      try {
        const { installed } = await getDreamingScheduleService().reconcile({
          aiIndex: after,
          previous: before,
          spaceId,
          request,
          mode,
          intervalOverrides,
        });
        created.push(...installed);
      } catch (error) {
        log.warn(`Could not apply dreaming settings to '${after.id}': ${describe(error)}`);
        warnings.push(`Could not apply the dreaming settings to the workflows: ${describe(error)}`);
      }
    }
    if (after.feedback_analysis || before.feedback_analysis) {
      try {
        const { installed } = await getFeedbackAnalysisScheduleService().reconcile({
          aiIndexId: after.id,
          spaceId,
          ...(after.feedback_analysis && { feedbackAnalysis: after.feedback_analysis }),
          ...(before.feedback_analysis && { previousFeedbackAnalysis: before.feedback_analysis }),
          paused: after.run_automations?.paused === true,
          mode,
          ...(intervalOverrides.feedback_analysis !== undefined && {
            intervalOverride: intervalOverrides.feedback_analysis,
          }),
          request,
        });
        if (installed) {
          created.push(feedbackAnalysisWorkflowIdFor(after.id, spaceId));
        }
      } catch (error) {
        log.warn(`Could not apply feedback analysis settings to '${after.id}': ${describe(error)}`);
        warnings.push(
          `Could not apply the feedback analysis settings to the workflow: ${describe(error)}`
        );
      }
    }
    return warnings.concat(await recordCreated(after, spaceId, created));
  };

  /** Enables or disables workflows as the caller; each failure comes back as a warning. */
  const setEnabled = async ({
    workflowIds,
    enabled,
    spaceId,
    request,
  }: {
    workflowIds: readonly string[];
    enabled: boolean;
    spaceId: string;
    request: KibanaRequest;
  }): Promise<string[]> => {
    const workflowsManagement = await getWorkflowsManagement();
    if (workflowIds.length === 0) {
      return [];
    }
    if (!workflowsManagement) {
      return ['Workflows is not available, so no automation was changed.'];
    }
    const warnings: string[] = [];
    for (const workflowId of workflowIds) {
      try {
        await workflowsManagement.updateWorkflow(workflowId, { enabled }, spaceId, request);
      } catch (error) {
        log.warn(
          `Could not ${enabled ? 'enable' : 'disable'} '${workflowId}': ${
            error instanceof Error ? error.message : String(error)
          }`
        );
        warnings.push(
          `Could not ${enabled ? 'enable' : 'disable'} '${workflowId}': ${
            error instanceof Error ? error.message : String(error)
          }`
        );
      }
    }
    return warnings;
  };

  const recordCreated = async (
    aiIndex: AiIndexItem,
    spaceId: string,
    created: string[]
  ): Promise<string[]> => {
    if (created.length === 0 || aiIndex.run_automations?.paused !== true) {
      return [];
    }
    try {
      await recordCreatedWhilePaused({ aiIndexId: aiIndex.id, spaceId, workflowIds: created });
      return [];
    } catch (error) {
      return [
        `Could not record the new automations for the resume: ${
          error instanceof Error ? error.message : String(error)
        }`,
      ];
    }
  };

  return {
    async get(params) {
      return (await read(params)).response;
    },

    async dryRun({ body, ...params }) {
      const { aiIndex, observations } = await read(params);
      const { budget } = body;
      if (budget === undefined || budget === 'custom') {
        throw new RunSettingsValidationError('A dry run needs a budget tier.');
      }
      const hasFeedbackWorkflow = observations.some(({ kind }) => kind === 'feedback_analysis');
      const blocked = tierBlockedReason(aiIndex, budget);
      const overwrites = overwritesOf(aiIndex, budget, mixedLearnEveryText(observations)).filter(
        ({ knob }) => knob !== 'analyze_feedback_every' || hasFeedbackWorkflow
      );
      return {
        overwrites: [
          ...overwrites,
          ...editedRowOverwrites(aiIndex, budget, observations, overwrites),
        ],
        ...(blocked !== undefined && { blocked_reason: blocked }),
      };
    },

    async put({ body, memoryEnabled, ...params }) {
      const { aiIndexId, spaceId, request } = params;
      const before = await getAiIndexService().get(aiIndexId, spaceId);
      if (
        !memoryEnabled &&
        body.knobs !== undefined &&
        Object.keys(body.knobs).some((knob) => knob !== 'analyze_feedback_every')
      ) {
        throw new RunSettingsValidationError(
          'Memory is turned off, so its settings cannot change.'
        );
      }

      let plan: RunSettingsPlan | undefined;
      const after = await getAiIndexService().updateRunSettings(aiIndexId, spaceId, (current) => {
        plan = planRunSettings(current, body);
        return plan.patch;
      });
      if (!plan) {
        throw new Error('The run settings plan was not computed');
      }
      const warnings = await applyToWorkflows({
        before,
        after,
        spaceId,
        request,
        mode: plan.mode,
        intervalOverrides: plan.intervalOverrides,
        memoryEnabled,
      });
      const { response } = await read({ ...params, memoryEnabled });
      return { ...response, warnings };
    },

    async pause({ userName, memoryEnabled, ...params }) {
      const { aiIndexId, spaceId, request } = params;
      const { aiIndex, observations } = await read({ ...params, memoryEnabled });
      const alreadyPaused = aiIndex.run_automations?.paused === true;
      const holdable = observations.filter(({ valid }) => valid);
      if (!alreadyPaused) {
        const snapshot = Object.fromEntries(
          holdable.map(({ workflowId, enabled }) => [workflowId, enabled])
        );
        await getAiIndexService().updateRunSettings(aiIndexId, spaceId, ({ run_automations }) => ({
          run_automations: {
            ...withoutResume(run_automations),
            paused: true,
            paused_at: new Date().toISOString(),
            paused_by: userName,
            snapshot,
          },
        }));
      }
      const warnings = await setEnabled({
        workflowIds: holdable.filter(({ enabled }) => enabled).map(({ workflowId }) => workflowId),
        enabled: false,
        spaceId,
        request,
      });
      const { response } = await read({ ...params, memoryEnabled });
      return { ...response, warnings };
    },

    async resume({ userName, memoryEnabled, ...params }) {
      const { aiIndexId, spaceId, request } = params;
      const { aiIndex, observations } = await read({ ...params, memoryEnabled });
      const snapshot = aiIndex.run_automations?.snapshot ?? {};
      const wasPaused = aiIndex.run_automations?.paused === true;
      const toEnable = observations.filter(
        ({ workflowId, valid, enabled }) =>
          valid && !enabled && (wasPaused ? snapshot[workflowId] === true : true)
      );
      if (wasPaused || toEnable.length > 0) {
        await getAiIndexService().updateRunSettings(aiIndexId, spaceId, ({ run_automations }) => {
          const { snapshot: _snapshot, ...rest } = run_automations ?? {};
          return {
            run_automations: {
              ...rest,
              paused: false,
              resumed_at: new Date().toISOString(),
              resumed_by: userName,
            },
          };
        });
      }
      const enableIds = toEnable.map(({ workflowId }) => workflowId);
      const warnings = await setEnabled({
        workflowIds: enableIds,
        enabled: true,
        spaceId,
        request,
      });
      // A pause that came in while the workflows were being enabled snapshotted them as they
      // were, off. Its resume would leave them off, and they would run while the AI index reads
      // as paused. The newer pause wins: they are recorded as on in its snapshot and held again.
      if (enableIds.length > 0) {
        const current = await getAiIndexService().get(aiIndexId, spaceId);
        if (current.run_automations?.paused === true) {
          // Only the pause that was seen is held again, and only if it is still the one stored
          // when its snapshot is written. A resume that came in since has enabled them for good.
          const seenPausedAt = current.run_automations.paused_at;
          let isRecorded = false;
          await getAiIndexService().updateRunSettings(aiIndexId, spaceId, ({ run_automations }) => {
            if (run_automations?.paused !== true || run_automations.paused_at !== seenPausedAt) {
              return undefined;
            }
            isRecorded = true;
            return {
              run_automations: {
                ...run_automations,
                snapshot: {
                  ...run_automations.snapshot,
                  ...Object.fromEntries(enableIds.map((id) => [id, true])),
                },
              },
            };
          });
          if (isRecorded) {
            warnings.push(
              ...(await setEnabled({ workflowIds: enableIds, enabled: false, spaceId, request }))
            );
          }
        }
      }
      const { response } = await read({ ...params, memoryEnabled });
      return { ...response, warnings };
    },

    async setWorkflowSchedule({ workflowId, interval, memoryEnabled, ...params }) {
      const { aiIndexId, spaceId, request } = params;
      const error = validateDreamingInterval(interval);
      if (error) {
        throw new RunSettingsValidationError(error);
      }
      const minutes = parseIntervalMinutes(interval);
      if (minutes === undefined) {
        throw new RunSettingsValidationError('The interval is not valid.');
      }
      const aiIndex = await getAiIndexService().get(aiIndexId, spaceId);
      const kind = managedKindOfWorkflowId(workflowId, aiIndexId, spaceId);
      if (kind !== undefined) {
        const observations = await observe(aiIndex, spaceId, request);
        if (!observations.some((observation) => observation.workflowId === workflowId)) {
          throw new RunSettingsWorkflowNotFoundError(workflowId);
        }
      }

      if (kind === 'feedback_analysis') {
        assertFeedbackWindowCovers(aiIndex.feedback_analysis, interval);
        await getFeedbackAnalysisScheduleService().reconcile({
          aiIndexId,
          spaceId,
          ...(aiIndex.feedback_analysis && { feedbackAnalysis: aiIndex.feedback_analysis }),
          ...(aiIndex.feedback_analysis && { previousFeedbackAnalysis: aiIndex.feedback_analysis }),
          paused: aiIndex.run_automations?.paused === true,
          intervalOverride: interval,
          request,
        });
      } else if (kind !== undefined) {
        await getDreamingScheduleService().reconcile({
          aiIndex,
          previous: aiIndex,
          spaceId,
          request,
          intervalOverrides: { [kind]: interval },
          onlyKinds: [kind],
        });
      } else {
        if (
          !aiIndex.automations.some(
            ({ type, value }) => type === 'workflow' && value === workflowId
          )
        ) {
          throw new RunSettingsWorkflowNotFoundError(workflowId);
        }
        const workflowsManagement = await getWorkflowsManagement();
        const detail = await workflowsManagement?.getWorkflow(workflowId, spaceId, request);
        if (!workflowsManagement || !detail?.yaml) {
          throw new RunSettingsWorkflowNotFoundError(workflowId);
        }
        const yaml = withScheduledInterval(detail.yaml, interval);
        if (yaml === undefined) {
          throw new RunSettingsValidationError('This automation does not run on a schedule.');
        }
        await workflowsManagement.updateWorkflow(workflowId, { yaml }, spaceId, request);
      }
      return (await read({ ...params, memoryEnabled })).response;
    },
  };
};
