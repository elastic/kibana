/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { getPageTriggerId, isPageTrigger } from '@kbn/workflows';
import { GLOBAL_WORKFLOW_SPACE_ID } from '@kbn/workflows/server';
import type { PageServiceAccountBindings } from './check_page_service_account';
import { checkPageServiceAccount, isPrivateWorkflow } from './check_page_service_account';
import type { WorkflowPageObjectRef, WorkflowPageRef } from '../pages/page_secret';
import type { WorkflowPageMissReason } from '../pages/types';
import type { WorkflowPagesSystemClient } from '../pages/workflow_pages_system_client';
import type { WorkflowProperties } from '../storage/workflow_storage';

export interface ResolveWorkflowPageDeps {
  /** Reads a workflow of the space. Returns null for a soft-deleted or global workflow. */
  getWorkflowSource: (id: string, spaceId: string) => Promise<WorkflowProperties | null>;
  pagesSystemClient: Pick<WorkflowPagesSystemClient, 'verifyPageSecret'>;
  serviceAccountBindings: PageServiceAccountBindings;
}

/** `ref` is the page the link id named, set once its secret matched. */
export type ResolveWorkflowPageResult =
  | { workflow: WorkflowProperties; ref: WorkflowPageRef }
  | { reason: WorkflowPageMissReason; ref?: WorkflowPageRef };

/**
 * Returns the workflow behind a page URL, or why the page must not run. The reason is for the
 * audit log: the visitor gets the same 404 for every miss. The secret is checked first, against
 * the page alone, so a visitor without it costs one page read and learns nothing about the
 * workflow.
 */
export const resolveWorkflowPage = async (
  { getWorkflowSource, pagesSystemClient, serviceAccountBindings }: ResolveWorkflowPageDeps,
  { page, secret }: { page: WorkflowPageObjectRef; secret: string }
): Promise<ResolveWorkflowPageResult> => {
  if (page.spaceId === GLOBAL_WORKFLOW_SPACE_ID) {
    return { reason: 'global_space' };
  }
  const verified = await pagesSystemClient.verifyPageSecret(page, secret);
  if ('reason' in verified) {
    return verified;
  }
  const { ref } = verified;
  const workflow = await getWorkflowSource(ref.workflowId, ref.spaceId);
  if (!workflow) {
    return { reason: 'workflow_not_found', ref };
  }
  // A page of an earlier workflow with the same id, left by a failed retire.
  if (workflow.created_at !== verified.workflowCreatedAt) {
    return { reason: 'stale_page', ref };
  }
  if (!workflow.enabled) {
    return { reason: 'workflow_disabled', ref };
  }
  if (!workflow.valid) {
    return { reason: 'workflow_invalid', ref };
  }
  const hasTrigger = workflow.definition?.triggers.some(
    (trigger) => isPageTrigger(trigger) && getPageTriggerId(trigger) === ref.pageId
  );
  if (!hasTrigger) {
    return { reason: 'trigger_missing', ref };
  }
  if (isPrivateWorkflow(workflow)) {
    return { reason: 'workflow_private', ref };
  }
  // The page runs without the visitor's identity, so its service account must be able to run it.
  const accountReason = await checkPageServiceAccount(serviceAccountBindings, {
    workflow,
    workflowId: ref.workflowId,
    spaceId: ref.spaceId,
  });
  return accountReason ? { reason: accountReason, ref } : { workflow, ref };
};
