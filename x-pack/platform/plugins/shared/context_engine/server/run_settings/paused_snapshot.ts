/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { KibanaRequest } from '@kbn/core/server';
import type { AiIndexService } from '../ai_indices/service';

/**
 * Records workflows created while Run automations is off as on in the pause snapshot, so a
 * resume enables them. Does nothing for an AI index that is not paused.
 */
export type RecordCreatedWhilePaused = (params: {
  aiIndexId: string;
  spaceId: string;
  workflowIds: readonly string[];
  /** Whether each workflow was enabled when it was attached. Missing ones count as enabled. */
  enabledBefore?: Readonly<Record<string, boolean>>;
}) => Promise<void>;

export const createPausedSnapshotRecorder =
  (getAiIndexService: () => Pick<AiIndexService, 'updateRunSettings'>): RecordCreatedWhilePaused =>
  async ({ aiIndexId, spaceId, workflowIds, enabledBefore }) => {
    if (workflowIds.length === 0) {
      return;
    }
    await getAiIndexService().updateRunSettings(aiIndexId, spaceId, ({ run_automations }) => {
      if (run_automations?.paused !== true) {
        return undefined;
      }
      return {
        run_automations: {
          ...run_automations,
          snapshot: {
            ...run_automations.snapshot,
            ...Object.fromEntries(workflowIds.map((id) => [id, enabledBefore?.[id] ?? true])),
          },
        },
      };
    });
  };

/** The workflows management calls that hold a new automation back while Run automations is off. */
export interface HoldWorkflowsApi {
  updateWorkflow(
    workflowId: string,
    workflow: { enabled: boolean },
    spaceId: string,
    request: KibanaRequest
  ): Promise<unknown>;
  /** Reads whether a workflow is enabled. Without it every attached workflow counts as enabled. */
  getWorkflow?(
    workflowId: string,
    spaceId: string,
    request: KibanaRequest
  ): Promise<unknown | null>;
}

/**
 * Disables automations that were just attached to an AI index that is paused, and records them as
 * on in the pause snapshot so a resume enables them. Does nothing for an AI index that is not
 * paused. Resolves the ids it held.
 */
export const holdNewAutomationsWhilePaused = async ({
  aiIndexService,
  workflowsManagement,
  aiIndexId,
  spaceId,
  workflowIds,
  request,
  canUpdate,
}: {
  aiIndexService: Pick<AiIndexService, 'get' | 'updateRunSettings'>;
  workflowsManagement: HoldWorkflowsApi | undefined;
  aiIndexId: string;
  spaceId: string;
  workflowIds: readonly string[];
  request: KibanaRequest;
  /**
   * Whether the caller may update workflows. Disabling a workflow is an update, so for a caller who
   * may not, the automation is left as it is and nothing is recorded.
   */
  canUpdate?: () => Promise<boolean>;
}): Promise<string[]> => {
  if (workflowIds.length === 0 || !workflowsManagement) {
    return [];
  }
  const aiIndex = await aiIndexService.get(aiIndexId, spaceId);
  if (aiIndex.run_automations?.paused !== true) {
    return [];
  }
  // Deliberate: a caller who may write the AI index but not update workflows can still attach an
  // automation, and it then runs although the index is paused. Holding it means disabling its
  // workflow, which is an update this caller may not make, and refusing the attach would make the
  // AI index API depend on a privilege it never needed. The automation is neither disabled nor
  // recorded in the snapshot.
  if (canUpdate && !(await canUpdate())) {
    return [];
  }
  const enabledBefore: Record<string, boolean> = {};
  for (const workflowId of workflowIds) {
    // A workflow that was already disabled stays off on resume.
    const detail = await workflowsManagement
      .getWorkflow?.(workflowId, spaceId, request)
      .catch(() => null);
    enabledBefore[workflowId] =
      (detail as { enabled?: boolean } | null | undefined)?.enabled ?? true;
    if (enabledBefore[workflowId]) {
      await workflowsManagement.updateWorkflow(workflowId, { enabled: false }, spaceId, request);
    }
  }
  await createPausedSnapshotRecorder(() => aiIndexService)({
    aiIndexId,
    spaceId,
    workflowIds,
    enabledBefore,
  });
  return [...workflowIds];
};
