/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { KibanaRequest, Logger } from '@kbn/core/server';
import pRetry from 'p-retry';
import {
  CONTEXT_ENGINE_DREAMING_BATCH_WORKFLOW_ID,
  CONTEXT_ENGINE_DREAMING_WORKFLOW_ID,
  CONTEXT_ENGINE_MAINTENANCE_WORKFLOW_ID,
  CONTEXT_ENGINE_RELATIONSHIPS_BATCH_WORKFLOW_ID,
  CONTEXT_ENGINE_RELATIONSHIPS_WORKFLOW_ID,
  CONTEXT_ENGINE_TRANSCRIPT_DREAMING_BATCH_WORKFLOW_ID,
  CONTEXT_ENGINE_TRANSCRIPT_DREAMING_WORKFLOW_ID,
} from '@kbn/workflows/managed';
import type {
  ContextEngineDreamingWorkflowTemplateValues,
  ContextEngineMaintenanceWorkflowTemplateValues,
} from '@kbn/workflows/managed';
import type { WorkflowExecutionDto, WorkflowExecutionListDto } from '@kbn/workflows';
import {
  ExecutionStatus,
  ExecutionStatusValues,
  ExecutionType,
  isTerminalStatus,
} from '@kbn/workflows';
import type { PluginScopedManagedWorkflowsApi } from '@kbn/workflows/server/types';
import {
  DEFAULT_DREAMING_INTERVAL,
  DEFAULT_MAINTENANCE_CONFLICT_RESOLUTION,
  MIN_DREAMING_INTERVAL_MINUTES,
  dreamingTypesOf,
  isDreamingOn,
  maintenanceConfigOf,
  type AiIndexDreamingConfig,
  type RunAiIndexDreamingResponse,
} from '../../common/dreaming';
import type { AiIndexItem } from '../../common/http_api/ai_indices';
import {
  sameInterval,
  knobValuesOf,
  type ManagedAutomationKind,
} from '../../common/run_settings_model';
import { DEFAULT_TRANSCRIPT_SETTLE_MINUTES } from '../../common/step_types/dreaming_memory';
import { parseIntervalMinutes } from '../../common/validation';
import type { AiIndexService } from '../ai_indices/service';
import type { WorkflowEnablementApi } from '../feedback_analysis/schedule';
import { DreamingNotSetUpError } from './dreaming_not_set_up_error';
import { DreamingRunNothingStartedError } from './dreaming_run_nothing_started_error';
import { managedWorkflowIdSuffixFor } from '../utils/managed_workflow_suffix';

type DreamingBatchDefinitionId =
  | typeof CONTEXT_ENGINE_DREAMING_BATCH_WORKFLOW_ID
  | typeof CONTEXT_ENGINE_RELATIONSHIPS_BATCH_WORKFLOW_ID;

/** Params for listing workflow runs during a manual dreaming trigger. */
export interface DreamingWorkflowExecutionsQuery {
  workflowId: string;
  statuses?: ExecutionStatus[];
  executionTypes?: ExecutionType[];
  omitStepRuns?: boolean;
  size?: number;
  request: KibanaRequest;
}

/** The workflows management API dreaming uses. */
export interface DreamingWorkflowsApi extends WorkflowEnablementApi {
  cancelAllActiveWorkflowExecutions(
    workflowId: string,
    spaceId: string,
    request: KibanaRequest
  ): Promise<void>;
  getWorkflowExecutions(
    params: DreamingWorkflowExecutionsQuery,
    spaceId: string
  ): Promise<WorkflowExecutionListDto>;
  getWorkflowExecution(
    workflowExecutionId: string,
    spaceId: string,
    options: { includeOutput?: boolean; request: KibanaRequest }
  ): Promise<WorkflowExecutionDto | null>;
}

const NON_TERMINAL_EXECUTION_STATUSES = ExecutionStatusValues.filter(
  (status) => !isTerminalStatus(status)
);

const CANCELLATION_POLLS = 30;
const CANCELLATION_POLL_MS = 1000;

const isRunInProgressError = (error: unknown): boolean =>
  error instanceof Error &&
  (error.message.includes('running executions') || error.message.includes('concurrency'));

export interface DreamingApplyParams {
  aiIndex: AiIndexItem;
  spaceId: string;
  request: KibanaRequest;
  /**
   * The AI index before the save that asked for this. An installed workflow keeps the interval it
   * runs at unless its interval intent changed since. Missing: every interval follows the intent.
   */
  previous?: AiIndexItem;
  /**
   * `intent` sets every interval from the document. `preserve` (default) leaves an installed
   * workflow's interval alone unless its intent changed since `previous`.
   */
  mode?: 'intent' | 'preserve';
  /** Runs one automation's workflow at this interval whatever the intent says. */
  intervalOverrides?: Partial<Record<ManagedAutomationKind, string>>;
  /**
   * Touches only these automations. The others are left as they are, so their workflows are not
   * updated, and their API keys are not refreshed, as the caller.
   */
  onlyKinds?: readonly ManagedAutomationKind[];
}

export interface DreamingApplyResult {
  /** Ids of the workflows this call installed new. */
  installed: string[];
}

export interface DreamingScheduleService {
  /**
   * Installs the dreaming and transcript dreaming workflows of an AI index that dreams, its
   * relationships workflow while Link relationships is on and its maintenance workflow while
   * maintenance is on, and removes them otherwise. A workflow that is already installed keeps its
   * enabled flag and, in `preserve` mode, its interval. A newly installed workflow is enabled
   * unless the AI index is paused.
   */
  reconcile(params: DreamingApplyParams): Promise<DreamingApplyResult>;
  /**
   * Installs the dreaming and relationships batch workflows that an installed workflow lacks, from
   * the values it was installed with, and confirms each is stored. A batch workflow that is already
   * installed is left as it is. Rejects when an install fails or does not store the workflow, so a
   * caller can hold back the upgrade of the workflows that run them. Resolves `skipped` and does
   * nothing when Workflows is not available.
   */
  installMissingBatchWorkflows(): Promise<'installed' | 'skipped'>;
  /** Removes the dreaming and maintenance workflows of an AI index. */
  remove(params: { aiIndexId: string; spaceId: string; request: KibanaRequest }): Promise<void>;
  /** Ids of attached dreaming workflows, or empty when dreaming is off. */
  getWorkflowIds(params: { aiIndex: AiIndexItem; spaceId: string }): string[];
  /** Runs the attached dreaming workflows now. */
  run(params: {
    aiIndex: AiIndexItem;
    spaceId: string;
    request: KibanaRequest;
  }): Promise<RunAiIndexDreamingResponse>;
}

/** The id of the dreaming workflow of an AI index. */
export const dreamingWorkflowIdFor = (aiIndexId: string, spaceId: string): string =>
  `${CONTEXT_ENGINE_DREAMING_WORKFLOW_ID}-${managedWorkflowIdSuffixFor(aiIndexId, spaceId)}`;

/** The id of the transcript dreaming workflow of an AI index. */
export const transcriptDreamingWorkflowIdFor = (aiIndexId: string, spaceId: string): string =>
  `${CONTEXT_ENGINE_TRANSCRIPT_DREAMING_WORKFLOW_ID}-${managedWorkflowIdSuffixFor(
    aiIndexId,
    spaceId
  )}`;

/** The id of the workflow dreaming runs each batch of an AI index with. */
export const dreamingBatchWorkflowIdFor = (aiIndexId: string, spaceId: string): string =>
  `${CONTEXT_ENGINE_DREAMING_BATCH_WORKFLOW_ID}-${managedWorkflowIdSuffixFor(aiIndexId, spaceId)}`;

/** The id of the workflow relationships runs each batch of an AI index with. */
export const relationshipsBatchWorkflowIdFor = (aiIndexId: string, spaceId: string): string =>
  `${CONTEXT_ENGINE_RELATIONSHIPS_BATCH_WORKFLOW_ID}-${managedWorkflowIdSuffixFor(
    aiIndexId,
    spaceId
  )}`;

/** The id of the workflow transcript dreaming runs each batch of an AI index with. */
export const transcriptDreamingBatchWorkflowIdFor = (aiIndexId: string, spaceId: string): string =>
  `${CONTEXT_ENGINE_TRANSCRIPT_DREAMING_BATCH_WORKFLOW_ID}-${managedWorkflowIdSuffixFor(
    aiIndexId,
    spaceId
  )}`;

/** The id of the workflow that links the facts and entities of an AI index. */
export const relationshipsWorkflowIdFor = (aiIndexId: string, spaceId: string): string =>
  `${CONTEXT_ENGINE_RELATIONSHIPS_WORKFLOW_ID}-${managedWorkflowIdSuffixFor(aiIndexId, spaceId)}`;

/** The id of the memory maintenance workflow of an AI index. */
export const maintenanceWorkflowIdFor = (aiIndexId: string, spaceId: string): string =>
  `${CONTEXT_ENGINE_MAINTENANCE_WORKFLOW_ID}-${managedWorkflowIdSuffixFor(aiIndexId, spaceId)}`;

/** Whether an AI index has dreaming on and configured to build something. */
export const shouldDream = ({ dreaming }: { dreaming?: AiIndexDreamingConfig }): boolean =>
  isDreamingOn(dreaming);

/** Whether an AI index dreams and has memory maintenance turned on. */
export const shouldMaintain = (aiIndex: { dreaming?: AiIndexDreamingConfig }): boolean =>
  shouldDream(aiIndex) && aiIndex.dreaming?.maintenance?.enabled === true;

/** The dreaming and maintenance workflow template values for an AI index. */
export const dreamingTemplateValuesFor = (
  aiIndex: AiIndexItem,
  dreaming: AiIndexDreamingConfig,
  spaceId: string
): ContextEngineDreamingWorkflowTemplateValues & ContextEngineMaintenanceWorkflowTemplateValues => {
  const { facts, entities, relationships } = dreamingTypesOf(dreaming);
  const maintenance = maintenanceConfigOf(dreaming.maintenance);
  return {
    aiIndexId: aiIndex.id,
    instanceKey: managedWorkflowIdSuffixFor(aiIndex.id, spaceId),
    memoriesIndex: aiIndex.dest.value,
    intervalMinutes:
      parseIntervalMinutes(dreaming.schedule?.interval ?? DEFAULT_DREAMING_INTERVAL) ??
      MIN_DREAMING_INTERVAL_MINUTES,
    connectorId: dreaming.connector_id ?? '',
    settleMinutes: dreaming.settle_minutes ?? DEFAULT_TRANSCRIPT_SETTLE_MINUTES,
    instructions: dreaming.instructions ?? '',
    factTypes: facts,
    entityTypes: entities,
    relationshipTypes: relationships,
    maintenanceIntervalMinutes:
      parseIntervalMinutes(maintenance.schedule.interval) ?? MIN_DREAMING_INTERVAL_MINUTES,
    maintenanceMode: maintenance.mode,
    maintenanceConflictResolution:
      maintenance.conflict_resolution ?? DEFAULT_MAINTENANCE_CONFLICT_RESOLUTION,
  };
};

const BATCH_DEFINITION_ID_BY_PARENT: ReadonlyMap<string, DreamingBatchDefinitionId> = new Map([
  [CONTEXT_ENGINE_DREAMING_WORKFLOW_ID, CONTEXT_ENGINE_DREAMING_BATCH_WORKFLOW_ID],
  [CONTEXT_ENGINE_RELATIONSHIPS_WORKFLOW_ID, CONTEXT_ENGINE_RELATIONSHIPS_BATCH_WORKFLOW_ID],
]);

const WORKFLOWS_UNAVAILABLE_MESSAGE = 'Workflows is not available in this environment';

const isWorkflowsUnavailableError = (error: unknown): boolean =>
  error instanceof Error && error.message === WORKFLOWS_UNAVAILABLE_MESSAGE;

const LISTING_RETRIES = 5;
const LISTING_RETRY_MS = 2000;

const DREAMING_WORKFLOWS = [
  {
    definitionId: CONTEXT_ENGINE_DREAMING_BATCH_WORKFLOW_ID,
    label: 'the dreaming batch workflow',
    workflowIdFor: dreamingBatchWorkflowIdFor,
    attach: false,
  },
  {
    definitionId: CONTEXT_ENGINE_DREAMING_WORKFLOW_ID,
    label: 'dreaming',
    workflowIdFor: dreamingWorkflowIdFor,
    attach: true,
  },
  {
    definitionId: CONTEXT_ENGINE_TRANSCRIPT_DREAMING_BATCH_WORKFLOW_ID,
    label: 'the transcript dreaming batch workflow',
    workflowIdFor: transcriptDreamingBatchWorkflowIdFor,
    attach: false,
  },
  {
    definitionId: CONTEXT_ENGINE_TRANSCRIPT_DREAMING_WORKFLOW_ID,
    label: 'transcript dreaming',
    workflowIdFor: transcriptDreamingWorkflowIdFor,
    attach: true,
  },
  {
    definitionId: CONTEXT_ENGINE_RELATIONSHIPS_BATCH_WORKFLOW_ID,
    label: 'the relationships batch workflow',
    workflowIdFor: relationshipsBatchWorkflowIdFor,
    attach: false,
  },
  {
    definitionId: CONTEXT_ENGINE_RELATIONSHIPS_WORKFLOW_ID,
    label: 'relationships',
    workflowIdFor: relationshipsWorkflowIdFor,
    attach: true,
  },
] as const;

/** Maintains what the dreaming workflows write, on its own schedule, while it is turned on. */
const MAINTENANCE_WORKFLOW = {
  definitionId: CONTEXT_ENGINE_MAINTENANCE_WORKFLOW_ID,
  label: 'memory maintenance',
  workflowIdFor: maintenanceWorkflowIdFor,
  attach: true,
} as const;

type DreamingWorkflow = (typeof DREAMING_WORKFLOWS)[number] | typeof MAINTENANCE_WORKFLOW;
type AttachedDreamingWorkflow = (typeof DREAMING_WORKFLOWS)[number] & { attach: true };

const ALL_WORKFLOWS: readonly DreamingWorkflow[] = [...DREAMING_WORKFLOWS, MAINTENANCE_WORKFLOW];

type DreamingAutomationKind = Exclude<ManagedAutomationKind, 'feedback_analysis'>;

interface DreamingAutomation {
  kind: DreamingAutomationKind;
  parent: DreamingWorkflow;
  /** The workflow the parent runs each batch with; installed and removed with it. */
  batch?: DreamingWorkflow;
}

const byDefinitionId = (definitionId: string): DreamingWorkflow => {
  const found = ALL_WORKFLOWS.find((workflow) => workflow.definitionId === definitionId);
  if (!found) {
    throw new Error(`Unknown dreaming workflow '${definitionId}'`);
  }
  return found;
};

/** The scheduled automations of an AI index that dreams, each with the batch workflow it runs. */
const AUTOMATIONS: readonly DreamingAutomation[] = [
  {
    kind: 'dreaming',
    parent: byDefinitionId(CONTEXT_ENGINE_DREAMING_WORKFLOW_ID),
    batch: byDefinitionId(CONTEXT_ENGINE_DREAMING_BATCH_WORKFLOW_ID),
  },
  {
    kind: 'transcript_dreaming',
    parent: byDefinitionId(CONTEXT_ENGINE_TRANSCRIPT_DREAMING_WORKFLOW_ID),
    batch: byDefinitionId(CONTEXT_ENGINE_TRANSCRIPT_DREAMING_BATCH_WORKFLOW_ID),
  },
  {
    kind: 'relationships',
    parent: byDefinitionId(CONTEXT_ENGINE_RELATIONSHIPS_WORKFLOW_ID),
    batch: byDefinitionId(CONTEXT_ENGINE_RELATIONSHIPS_BATCH_WORKFLOW_ID),
  },
  { kind: 'tidy_up', parent: MAINTENANCE_WORKFLOW },
];

/** The kinds of dreaming automation an AI index runs, by its document intent. */
export const dreamingAutomationKindsOf = (aiIndex: AiIndexItem): DreamingAutomationKind[] =>
  AUTOMATIONS.filter((automation) => shouldRun(automation, aiIndex)).map(({ kind }) => kind);

/** Whether the document intent has this automation installed. */
function shouldRun({ kind }: DreamingAutomation, aiIndex: AiIndexItem): boolean {
  if (!shouldDream(aiIndex)) {
    return false;
  }
  const values = knobValuesOf(aiIndex);
  switch (kind) {
    case 'relationships':
      return values.linkRelationships;
    case 'tidy_up':
      return values.tidyUp.enabled;
    default:
      return true;
  }
}

/** The interval a kind of automation is meant to run at, by the document. */
const intentIntervalOf = (kind: DreamingAutomationKind, aiIndex: AiIndexItem): string => {
  const values = knobValuesOf(aiIndex);
  return kind === 'tidy_up' ? values.tidyUp.every : values.learnEvery;
};

interface AppliedWorkflow {
  intervalMinutes: number;
  enabled: boolean;
  valid: boolean | undefined;
}

/** What an installed workflow runs at now, or `undefined` when it is not installed. */
const readApplied = async ({
  client,
  workflowsManagement,
  workflowId,
  spaceId,
  request,
  intervalKey,
}: {
  client: PluginScopedManagedWorkflowsApi;
  workflowsManagement: DreamingWorkflowsApi;
  workflowId: string;
  spaceId: string;
  request: KibanaRequest;
  intervalKey: 'intervalMinutes' | 'maintenanceIntervalMinutes';
}): Promise<AppliedWorkflow | undefined> => {
  const state = await client.getInstalledWorkflowState(workflowId, spaceId);
  if (!state) {
    return undefined;
  }
  const stored = (state.templateValues as Record<string, unknown> | null)?.[intervalKey];
  const detail = await workflowsManagement.getWorkflow(workflowId, spaceId, request);
  return {
    intervalMinutes:
      typeof stored === 'number' && stored > 0 ? stored : MIN_DREAMING_INTERVAL_MINUTES,
    enabled: detail?.enabled ?? true,
    valid: detail?.valid,
  };
};

/**
 * The ids of the workflows dreaming attaches to an AI index as automations. A managed AI index
 * runs the same workflows without the attachment, so these are also the ids to look for when
 * attributing their runs.
 */
export const attachedDreamingWorkflowIdsFor = (aiIndexId: string, spaceId: string): string[] =>
  ALL_WORKFLOWS.filter(({ attach }) => attach).map(({ workflowIdFor }) =>
    workflowIdFor(aiIndexId, spaceId)
  );

/** Every parent workflow that runs its model calls in a batch workflow of its own. */
const BATCH_DEFINITION_ID_PAIRS: ReadonlyArray<readonly [string, string]> = [
  ...BATCH_DEFINITION_ID_BY_PARENT,
  [
    CONTEXT_ENGINE_TRANSCRIPT_DREAMING_WORKFLOW_ID,
    CONTEXT_ENGINE_TRANSCRIPT_DREAMING_BATCH_WORKFLOW_ID,
  ],
];

/**
 * The parent workflows of an AI index with the batch workflow each runs its model calls in. A
 * batch workflow is never attached, so its runs are attributed to its parent.
 */
export const dreamingBatchWorkflowPairsFor = (
  aiIndexId: string,
  spaceId: string
): Array<{ parentId: string; batchId: string }> => {
  const suffix = managedWorkflowIdSuffixFor(aiIndexId, spaceId);
  return BATCH_DEFINITION_ID_PAIRS.map(([parentDefinitionId, batchDefinitionId]) => ({
    parentId: `${parentDefinitionId}-${suffix}`,
    batchId: `${batchDefinitionId}-${suffix}`,
  }));
};

export const createDreamingScheduleService = ({
  logger,
  getManagedWorkflowsClient,
  getWorkflowsManagement,
  getAiIndexService,
}: {
  logger: Logger;
  getManagedWorkflowsClient: () => Promise<PluginScopedManagedWorkflowsApi>;
  /** Resolves to `undefined` without workflows management. */
  getWorkflowsManagement: () => Promise<DreamingWorkflowsApi | undefined>;
  getAiIndexService: () => AiIndexService;
}): DreamingScheduleService => {
  const log = logger.get('dreaming_schedule');

  const waitForNoActiveExecutions = (
    workflowsManagement: DreamingWorkflowsApi,
    workflowId: string,
    spaceId: string,
    request: KibanaRequest
  ) =>
    pRetry(
      async () => {
        const active = await workflowsManagement.getWorkflowExecutions(
          { workflowId, statuses: NON_TERMINAL_EXECUTION_STATUSES, size: 1, request },
          spaceId
        );
        if (active.total > 0) {
          throw new Error(`The cancelled runs of workflow '${workflowId}' have not stopped`);
        }
      },
      { retries: CANCELLATION_POLLS, minTimeout: CANCELLATION_POLL_MS, factor: 1 }
    );

  const uninstall = async (
    workflow: DreamingWorkflow,
    aiIndexId: string,
    spaceId: string,
    request: KibanaRequest
  ) => {
    const client = await getManagedWorkflowsClient();
    const run = () =>
      client.uninstall(workflow.definitionId, {
        spaceId,
        workflowIdSuffix: managedWorkflowIdSuffixFor(aiIndexId, spaceId),
      });
    try {
      await run();
      return;
    } catch (error) {
      const workflowsManagement = await getWorkflowsManagement();
      if (!isRunInProgressError(error) || !workflowsManagement) {
        throw error;
      }
      const workflowId = workflow.workflowIdFor(aiIndexId, spaceId);
      await workflowsManagement.cancelAllActiveWorkflowExecutions(workflowId, spaceId, request);
      await waitForNoActiveExecutions(workflowsManagement, workflowId, spaceId, request);
    }
    await run();
  };

  const automationFor = (workflow: DreamingWorkflow, aiIndexId: string, spaceId: string) =>
    ({ type: 'workflow', value: workflow.workflowIdFor(aiIndexId, spaceId) }) as const;

  const attachedWorkflows = DREAMING_WORKFLOWS.filter(
    (workflow): workflow is AttachedDreamingWorkflow => workflow.attach
  );

  /** The attached workflows an AI index has installed: relationships only while it links them. */
  const attachedWorkflowsOf = (aiIndex: AiIndexItem): AttachedDreamingWorkflow[] => {
    const kinds = dreamingAutomationKindsOf(aiIndex);
    return attachedWorkflows.filter(
      (workflow) =>
        workflow.definitionId !== CONTEXT_ENGINE_RELATIONSHIPS_WORKFLOW_ID ||
        kinds.includes('relationships')
    );
  };

  type StartWorkflowResult =
    | RunAiIndexDreamingResponse['executions'][number]
    | { failed: string }
    | { skipped: string };

  const classifyExecution = async ({
    executionId,
    workflowId,
    spaceId,
    request,
    workflowsManagement,
  }: {
    executionId: string;
    workflowId: string;
    spaceId: string;
    request: KibanaRequest;
    workflowsManagement: DreamingWorkflowsApi | undefined;
  }): Promise<StartWorkflowResult> => {
    if (!workflowsManagement) {
      return { workflow_id: workflowId, execution_id: executionId };
    }
    let execution: WorkflowExecutionDto | null;
    try {
      execution = await workflowsManagement.getWorkflowExecution(executionId, spaceId, {
        request,
      });
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      log.debug(
        () =>
          `Could not read status for dreaming execution '${executionId}' on '${workflowId}': ${message}`
      );
      return { workflow_id: workflowId, execution_id: executionId };
    }
    if (execution === null) {
      return { workflow_id: workflowId, execution_id: executionId };
    }
    if (execution.status === ExecutionStatus.SKIPPED) {
      return { skipped: workflowId };
    }
    return { workflow_id: workflowId, execution_id: executionId };
  };

  const hasActiveProductionExecution = async (
    workflowsManagement: DreamingWorkflowsApi,
    workflowId: string,
    spaceId: string,
    request: KibanaRequest
  ): Promise<boolean> => {
    const active = await workflowsManagement.getWorkflowExecutions(
      {
        workflowId,
        executionTypes: [ExecutionType.PRODUCTION],
        statuses: NON_TERMINAL_EXECUTION_STATUSES,
        omitStepRuns: true,
        size: 1,
        request,
      },
      spaceId
    );
    return active.results.length > 0;
  };

  const startWorkflow = async ({
    workflow,
    aiIndex,
    spaceId,
    request,
  }: {
    workflow: AttachedDreamingWorkflow;
    aiIndex: AiIndexItem;
    spaceId: string;
    request: KibanaRequest;
  }): Promise<StartWorkflowResult> => {
    const workflowId = workflow.workflowIdFor(aiIndex.id, spaceId);
    try {
      const workflowsManagement = await getWorkflowsManagement();
      if (workflowsManagement) {
        try {
          if (
            await hasActiveProductionExecution(workflowsManagement, workflowId, spaceId, request)
          ) {
            return { skipped: workflowId };
          }
        } catch (precheckError) {
          const message =
            precheckError instanceof Error ? precheckError.message : String(precheckError);
          log.debug(
            () =>
              `Could not check for an active dreaming run on '${workflowId}' before starting: ${message}`
          );
        }
      }

      const client = await getManagedWorkflowsClient();
      const executionId = await client.execute(request, workflow.definitionId, {
        spaceId,
        workflowIdSuffix: managedWorkflowIdSuffixFor(aiIndex.id, spaceId),
      });
      return await classifyExecution({
        executionId,
        workflowId,
        spaceId,
        request,
        workflowsManagement,
      });
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      if (isRunInProgressError(error)) {
        log.debug(
          () =>
            `Dreaming workflow '${workflowId}' for AI index '${aiIndex.id}' is already running: ${message}`
        );
      } else {
        log.warn(
          `Could not start dreaming workflow '${workflowId}' for AI index '${aiIndex.id}': ${message}`
        );
      }
      return { failed: workflowId };
    }
  };

  const detach = async (
    workflow: DreamingWorkflow,
    aiIndex: AiIndexItem,
    spaceId: string,
    request: KibanaRequest
  ) => {
    await uninstall(workflow, aiIndex.id, spaceId, request);
    if (workflow.attach && !aiIndex.managed) {
      await getAiIndexService().removeAutomation(
        aiIndex.id,
        spaceId,
        automationFor(workflow, aiIndex.id, spaceId)
      );
    }
  };

  return {
    async reconcile({
      aiIndex,
      spaceId,
      request,
      previous,
      mode = 'preserve',
      intervalOverrides = {},
      onlyKinds,
    }) {
      const { id: aiIndexId, dreaming } = aiIndex;
      if (!dreaming || !shouldDream(aiIndex)) {
        for (const workflow of ALL_WORKFLOWS) {
          await detach(workflow, aiIndex, spaceId, request);
        }
        log.debug(() => `Removed dreaming for AI index '${aiIndexId}' in space '${spaceId}'`);
        return { installed: [] };
      }

      const workflowsManagement = await getWorkflowsManagement();
      if (!workflowsManagement) {
        throw new Error(
          `Cannot schedule dreaming for AI index '${aiIndexId}': the workflows management plugin is not available to enable the workflow, and installing it alone would leave it unscheduled.`
        );
      }

      const paused = aiIndex.run_automations?.paused === true;
      const baseValues = dreamingTemplateValuesFor(aiIndex, dreaming, spaceId);
      const client = await getManagedWorkflowsClient();
      const installed: string[] = [];
      for (const automation of AUTOMATIONS) {
        const { parent, batch, kind } = automation;
        if (onlyKinds && !onlyKinds.includes(kind)) {
          continue;
        }
        if (!shouldRun(automation, aiIndex)) {
          if (batch) {
            await detach(batch, aiIndex, spaceId, request);
          }
          await detach(parent, aiIndex, spaceId, request);
          continue;
        }

        const parentId = parent.workflowIdFor(aiIndexId, spaceId);
        const applied = await readApplied({
          client,
          workflowsManagement,
          workflowId: parentId,
          spaceId,
          request,
          intervalKey: kind === 'tidy_up' ? 'maintenanceIntervalMinutes' : 'intervalMinutes',
        });
        const intent = intentIntervalOf(kind, aiIndex);
        const intentChanged =
          previous === undefined || !sameInterval(intentIntervalOf(kind, previous), intent);
        const override = intervalOverrides[kind];
        const intervalMinutes =
          override !== undefined
            ? (parseIntervalMinutes(override) ?? MIN_DREAMING_INTERVAL_MINUTES)
            : applied && mode === 'preserve' && !intentChanged
              ? applied.intervalMinutes
              : (parseIntervalMinutes(intent) ?? MIN_DREAMING_INTERVAL_MINUTES);
        const values =
          kind === 'tidy_up'
            ? { ...baseValues, maintenanceIntervalMinutes: intervalMinutes }
            : { ...baseValues, intervalMinutes };

        if (batch) {
          await client.install(batch.definitionId, {
            spaceId,
            workflowIdSuffix: managedWorkflowIdSuffixFor(aiIndexId, spaceId),
            values,
          });
          await workflowsManagement.updateWorkflow(
            batch.workflowIdFor(aiIndexId, spaceId),
            { enabled: true },
            spaceId,
            request
          );
        }
        await client.install(parent.definitionId, {
          spaceId,
          workflowIdSuffix: managedWorkflowIdSuffixFor(aiIndexId, spaceId),
          values,
        });
        if (!applied) {
          installed.push(parentId);
        }
        // An invalid workflow is never enabled. One disabled outside this page stays disabled
        // until the caller resumes it, unless the AI index is paused, which disables all.
        const enabled = paused ? false : applied ? applied.enabled : true;
        if (applied?.valid !== false) {
          await workflowsManagement.updateWorkflow(parentId, { enabled }, spaceId, request);
        }

        if (parent.attach && !aiIndex.managed) {
          await getAiIndexService().addAutomation(
            aiIndexId,
            spaceId,
            automationFor(parent, aiIndexId, spaceId)
          );
        }
        log.info(
          `Installed ${parent.label} for AI index '${aiIndexId}' in space '${spaceId}' every ${intervalMinutes}m${
            enabled ? ', running as the user who saved its config' : ', disabled'
          }`
        );
      }
      return { installed };
    },

    async installMissingBatchWorkflows() {
      const client = await getManagedWorkflowsClient();
      let states: Awaited<ReturnType<typeof client.listInstalledWorkflowStates>>;
      try {
        states = await pRetry(() => client.listInstalledWorkflowStates(), {
          retries: LISTING_RETRIES,
          minTimeout: LISTING_RETRY_MS,
          onFailedAttempt: (error) => {
            if (isWorkflowsUnavailableError(error)) {
              throw error;
            }
          },
        });
      } catch (error) {
        if (isWorkflowsUnavailableError(error)) {
          log.debug(() => 'Workflows is not available, so there are no batch workflows to install');
          return 'skipped';
        }
        throw error;
      }
      for (const { definitionId, spaceId, templateValues } of states) {
        const batchDefinitionId = definitionId
          ? BATCH_DEFINITION_ID_BY_PARENT.get(definitionId)
          : undefined;
        if (!batchDefinitionId || !templateValues) {
          continue;
        }
        const values = templateValues as unknown as ContextEngineDreamingWorkflowTemplateValues;
        const batchWorkflowId = `${batchDefinitionId}-${values.instanceKey}`;
        if (await client.getInstalledWorkflowState(batchWorkflowId, spaceId)) {
          continue;
        }
        await client.install(batchDefinitionId, {
          spaceId,
          workflowIdSuffix: values.instanceKey,
          values,
        });
        if (!(await client.getInstalledWorkflowState(batchWorkflowId, spaceId))) {
          throw new Error(`The batch workflow '${batchWorkflowId}' was not stored`);
        }
      }
      return 'installed';
    },

    async remove({ aiIndexId, spaceId, request }) {
      const failures: string[] = [];
      for (const workflow of ALL_WORKFLOWS) {
        try {
          await uninstall(workflow, aiIndexId, spaceId, request);
        } catch (error) {
          failures.push(
            `${workflow.label}: ${error instanceof Error ? error.message : String(error)}`
          );
        }
      }
      if (failures.length > 0) {
        throw new Error(`Failed to remove ${failures.join('; ')}`);
      }
      log.debug(() => `Removed dreaming for deleted AI index '${aiIndexId}' in space '${spaceId}'`);
    },

    getWorkflowIds({ aiIndex, spaceId }) {
      if (!shouldDream(aiIndex)) {
        return [];
      }
      return attachedWorkflowsOf(aiIndex).map((workflow) =>
        workflow.workflowIdFor(aiIndex.id, spaceId)
      );
    },

    async run({ aiIndex, spaceId, request }) {
      if (!shouldDream(aiIndex)) {
        throw new DreamingNotSetUpError(aiIndex.id);
      }

      const results = await Promise.allSettled(
        attachedWorkflowsOf(aiIndex).map((workflow) =>
          startWorkflow({ workflow, aiIndex, spaceId, request })
        )
      );

      const outcomes = results.flatMap((result) => {
        if (result.status === 'fulfilled') {
          return [result.value];
        }
        log.warn(
          `Dreaming manual run failed for AI index '${aiIndex.id}': ${
            result.reason instanceof Error ? result.reason.message : String(result.reason)
          }`
        );
        return [];
      });

      const failed = outcomes.flatMap((outcome) => ('failed' in outcome ? [outcome.failed] : []));
      const skipped = outcomes.flatMap((outcome) =>
        'skipped' in outcome ? [outcome.skipped] : []
      );
      const executions = outcomes.flatMap((outcome) =>
        'failed' in outcome || 'skipped' in outcome ? [] : [outcome]
      );

      if (executions.length === 0 && skipped.length === 0) {
        throw new DreamingRunNothingStartedError(aiIndex.id);
      }

      return { executions, failed, skipped };
    },
  };
};
