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
  MIN_DREAMING_INTERVAL_MINUTES,
  dreamingTypesOf,
  isDreamingOn,
  maintenanceConfigOf,
  type AiIndexDreamingConfig,
  type RunAiIndexDreamingResponse,
} from '../../common/dreaming';
import { budgetOf, budgetRunsRelationships, isBudgetTier } from '../../common/dreaming_budget';
import type { AiIndexItem } from '../../common/http_api/ai_indices';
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
  getWorkflow(
    workflowId: string,
    spaceId: string,
    request: KibanaRequest
  ): Promise<{ yaml: string; enabled?: boolean } | null>;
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

const CANCELLED_RUN_RETRIES = 5;
const CANCELLED_RUN_RETRY_MS = 1000;

const isRunInProgressError = (error: unknown): boolean =>
  error instanceof Error &&
  (error.message.includes('running executions') || error.message.includes('concurrency'));

export interface DreamingScheduleService {
  /**
   * Installs and enables the dreaming and transcript dreaming workflows of an AI index that dreams,
   * and its maintenance workflow while maintenance is on, and removes them otherwise. The budget
   * decides whether the relationships workflow is enabled: on for Normal and Heavy, off for
   * Light, and for Custom on at first install and then left as it is.
   */
  reconcile(params: {
    aiIndex: AiIndexItem;
    spaceId: string;
    request: KibanaRequest;
  }): Promise<void>;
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
  /** Ids of attached dreaming workflows, or empty when dreaming is off. Light leaves out relationships. */
  getWorkflowIds(params: { aiIndex: AiIndexItem; spaceId: string }): string[];
  /** Runs the attached dreaming workflows now, leaving out a relationships workflow that is disabled. */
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

/** Whether a workflow is the one that links the facts and entities of an AI index. */
const isRelationshipsWorkflow = (workflow: DreamingWorkflow): boolean =>
  workflow.definitionId === CONTEXT_ENGINE_RELATIONSHIPS_WORKFLOW_ID;

const ALL_WORKFLOWS: readonly DreamingWorkflow[] = [...DREAMING_WORKFLOWS, MAINTENANCE_WORKFLOW];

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
      await workflowsManagement.cancelAllActiveWorkflowExecutions(
        workflow.workflowIdFor(aiIndexId, spaceId),
        spaceId,
        request
      );
    }
    await pRetry(run, {
      retries: CANCELLED_RUN_RETRIES,
      minTimeout: CANCELLED_RUN_RETRY_MS,
      factor: 1,
      onFailedAttempt: (error) => {
        if (!isRunInProgressError(error)) {
          throw error;
        }
      },
    });
  };

  const automationFor = (workflow: DreamingWorkflow, aiIndexId: string, spaceId: string) =>
    ({ type: 'workflow', value: workflow.workflowIdFor(aiIndexId, spaceId) }) as const;

  const attachedWorkflows = DREAMING_WORKFLOWS.filter(
    (workflow): workflow is AttachedDreamingWorkflow => workflow.attach
  );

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

  /** Whether the budget of an AI index leaves the relationships workflow off. */
  const skipsRelationships = (aiIndex: AiIndexItem, workflow: DreamingWorkflow): boolean => {
    const budget = budgetOf(aiIndex);
    return (
      isRelationshipsWorkflow(workflow) && isBudgetTier(budget) && !budgetRunsRelationships(budget)
    );
  };

  /** Whether a Custom AI index has switched its installed relationships workflow off. */
  const isDisabledRelationships = async (
    workflow: DreamingWorkflow,
    aiIndex: AiIndexItem,
    spaceId: string,
    request: KibanaRequest,
    workflowsManagement: DreamingWorkflowsApi | undefined
  ): Promise<boolean> => {
    if (!isRelationshipsWorkflow(workflow) || !workflowsManagement) {
      return false;
    }
    try {
      const installed = await workflowsManagement.getWorkflow(
        workflow.workflowIdFor(aiIndex.id, spaceId),
        spaceId,
        request
      );
      return installed?.enabled === false;
    } catch (error) {
      log.debug(
        () =>
          `Could not read whether relationships is enabled for AI index '${
            aiIndex.id
          }': ${error instanceof Error ? error.message : String(error)}`
      );
      return false;
    }
  };

  return {
    async reconcile({ aiIndex, spaceId, request }) {
      const { id: aiIndexId, dreaming } = aiIndex;
      if (!dreaming || !shouldDream(aiIndex)) {
        for (const workflow of ALL_WORKFLOWS) {
          await detach(workflow, aiIndex, spaceId, request);
        }
        log.debug(() => `Removed dreaming for AI index '${aiIndexId}' in space '${spaceId}'`);
        return;
      }

      const workflowsManagement = await getWorkflowsManagement();
      if (!workflowsManagement) {
        throw new Error(
          `Cannot schedule dreaming for AI index '${aiIndexId}': the workflows management plugin is not available to enable the workflow, and installing it alone would leave it unscheduled.`
        );
      }

      const values = dreamingTemplateValuesFor(aiIndex, dreaming, spaceId);
      const maintain = shouldMaintain(aiIndex);
      const budget = budgetOf(aiIndex);
      const client = await getManagedWorkflowsClient();
      for (const workflow of maintain ? ALL_WORKFLOWS : DREAMING_WORKFLOWS) {
        const workflowId = workflow.workflowIdFor(aiIndexId, spaceId);
        const keepsEnabledState =
          isRelationshipsWorkflow(workflow) &&
          budget === 'custom' &&
          Boolean(await client.getInstalledWorkflowState(workflowId, spaceId));
        const keptEnabled = keepsEnabledState
          ? (await workflowsManagement.getWorkflow(workflowId, spaceId, request))?.enabled
          : undefined;
        await client.install(workflow.definitionId, {
          spaceId,
          workflowIdSuffix: managedWorkflowIdSuffixFor(aiIndexId, spaceId),
          values,
        });

        // Updating the workflow, even with the state it already has, syncs its schedule to the new interval.
        const enabled =
          keptEnabled ??
          (!isRelationshipsWorkflow(workflow) ||
            !isBudgetTier(budget) ||
            budgetRunsRelationships(budget));
        await workflowsManagement.updateWorkflow(workflowId, { enabled }, spaceId, request);

        if (workflow.attach && !aiIndex.managed) {
          const automation = automationFor(workflow, aiIndexId, spaceId);
          if (skipsRelationships(aiIndex, workflow)) {
            await getAiIndexService().removeAutomation(aiIndexId, spaceId, automation);
          } else {
            await getAiIndexService().addAutomation(aiIndexId, spaceId, automation);
          }
        }

        const intervalMinutes =
          workflow === MAINTENANCE_WORKFLOW
            ? values.maintenanceIntervalMinutes
            : values.intervalMinutes;
        log.info(
          `Installed ${workflow.label} for AI index '${aiIndexId}' in space '${spaceId}' every ${intervalMinutes}m, running as the user who saved its config`
        );
      }
      if (!maintain) {
        await detach(MAINTENANCE_WORKFLOW, aiIndex, spaceId, request);
      }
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
      for (const workflow of ALL_WORKFLOWS) {
        await uninstall(workflow, aiIndexId, spaceId, request);
      }
      log.debug(() => `Removed dreaming for deleted AI index '${aiIndexId}' in space '${spaceId}'`);
    },

    getWorkflowIds({ aiIndex, spaceId }) {
      if (!shouldDream(aiIndex)) {
        return [];
      }
      return attachedWorkflows
        .filter((workflow) => !skipsRelationships(aiIndex, workflow))
        .map((workflow) => workflow.workflowIdFor(aiIndex.id, spaceId));
    },

    async run({ aiIndex, spaceId, request }) {
      if (!shouldDream(aiIndex)) {
        throw new DreamingNotSetUpError(aiIndex.id);
      }

      const workflowsManagement = await getWorkflowsManagement();
      const runnable: AttachedDreamingWorkflow[] = [];
      for (const workflow of attachedWorkflows) {
        if (
          !skipsRelationships(aiIndex, workflow) &&
          !(await isDisabledRelationships(workflow, aiIndex, spaceId, request, workflowsManagement))
        ) {
          runnable.push(workflow);
        }
      }
      const results = await Promise.allSettled(
        runnable.map((workflow) => startWorkflow({ workflow, aiIndex, spaceId, request }))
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
