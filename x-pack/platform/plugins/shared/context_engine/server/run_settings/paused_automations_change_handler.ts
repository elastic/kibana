/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { KibanaRequest } from '@kbn/core/server';
import type { AiIndexChangeHandler } from '../ai_indices/changes';
import type { AiIndexService } from '../ai_indices/service';
import { managedKindOfWorkflowId } from './managed_automations';
import { holdNewAutomationsWhilePaused, type HoldWorkflowsApi } from './paused_snapshot';

export const PAUSED_AUTOMATIONS_CHANGE_HANDLER_ID = 'run_automations_paused_automations';

/**
 * Holds an automation attached to an AI index while Run automations is off: it is disabled and
 * recorded as on, so a resume enables it. Managed automations are held by their own schedule
 * services.
 */
export const createPausedAutomationsChangeHandler = ({
  getAiIndexService,
  getWorkflowsManagement,
  canUpdateWorkflows,
}: {
  getAiIndexService: () => Pick<AiIndexService, 'get' | 'updateRunSettings'>;
  getWorkflowsManagement: () => Promise<HoldWorkflowsApi | undefined>;
  /** Whether the caller may update workflows, which holding an automation needs. */
  canUpdateWorkflows: (request: KibanaRequest, spaceId: string) => Promise<boolean>;
}): AiIndexChangeHandler => ({
  id: PAUSED_AUTOMATIONS_CHANGE_HANDLER_ID,
  fields: ['automations'],
  onChange: async ({ aiIndexId, spaceId, request, previous, current }) => {
    if (!current) {
      return;
    }
    const before = new Set(
      (previous?.automations ?? []).flatMap(({ type, value }) =>
        type === 'workflow' ? [value] : []
      )
    );
    const added = current.automations.flatMap(({ type, value }) =>
      type === 'workflow' &&
      !before.has(value) &&
      managedKindOfWorkflowId(value, aiIndexId, spaceId) === undefined
        ? [value]
        : []
    );
    await holdNewAutomationsWhilePaused({
      aiIndexService: getAiIndexService(),
      workflowsManagement: await getWorkflowsManagement(),
      aiIndexId,
      spaceId,
      workflowIds: added,
      request,
      canUpdate: () => canUpdateWorkflows(request, spaceId),
    });
  },
});
