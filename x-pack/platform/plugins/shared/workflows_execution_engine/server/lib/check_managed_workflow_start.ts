/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import Boom from '@hapi/boom';
import { i18n } from '@kbn/i18n';
import type { WorkflowRepository } from '@kbn/workflows';
import { INTERNAL_TEST_WORKFLOW_ID } from '@kbn/workflows/server';
import type {
  ManagedWorkflowExecutionSubject,
  WorkflowsExtensionsServerPluginStart,
} from '@kbn/workflows-extensions/server';

type WorkflowStart =
  | { source: 'scheduled'; workflow: ManagedWorkflowExecutionSubject }
  | {
      source: 'request';
      workflow: ManagedWorkflowExecutionSubject;
      storedWorkflow: ManagedWorkflowExecutionSubject | null | undefined;
    }
  | {
      source: 'stepTest';
      workflow: ManagedWorkflowExecutionSubject & { id: string };
      workflowRepository: Pick<WorkflowRepository, 'getWorkflow'>;
    };

/** A pause skips a scheduled tick and rejects a requested start with a conflict. */
export const checkManagedWorkflowStart = async (
  extensions: Pick<WorkflowsExtensionsServerPluginStart, 'canStartManagedWorkflow'>,
  spaceId: string,
  start: WorkflowStart
): Promise<boolean> => {
  let subject = start.workflow;
  if (start.source === 'stepTest') {
    if (start.workflow.id === INTERNAL_TEST_WORKFLOW_ID) return true;
    // The ephemeral step test omits the saved workflow's owner.
    const saved = await start.workflowRepository.getWorkflow(start.workflow.id, spaceId, {
      includeGlobal: true,
    });
    subject = saved ?? start.workflow;
  } else if (start.source === 'request') {
    subject = start.storedWorkflow ?? start.workflow;
  }

  const allowed = await extensions.canStartManagedWorkflow(subject, spaceId);
  if (!allowed && start.source !== 'scheduled') {
    throw Boom.conflict(
      i18n.translate('workflowsExecutionEngine.managedWorkflowPaused', {
        defaultMessage:
          'New executions of this workflow are paused by its owner "{owner}" in this space.',
        values: { owner: subject.managedBy ?? '' },
      })
    );
  }
  return allowed;
};
