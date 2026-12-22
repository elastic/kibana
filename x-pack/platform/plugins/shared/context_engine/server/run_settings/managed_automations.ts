/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { ManagedAutomationKind } from '../../common/run_settings_model';
import { MANAGED_AUTOMATION_KINDS } from '../../common/run_settings_model';
import {
  dreamingWorkflowIdFor,
  maintenanceWorkflowIdFor,
  relationshipsWorkflowIdFor,
  transcriptDreamingWorkflowIdFor,
} from '../dreaming/schedule';
import { feedbackAnalysisWorkflowIdFor } from '../feedback_analysis/schedule';

const WORKFLOW_ID_FOR: Record<
  ManagedAutomationKind,
  (aiIndexId: string, spaceId: string) => string
> = {
  dreaming: dreamingWorkflowIdFor,
  transcript_dreaming: transcriptDreamingWorkflowIdFor,
  relationships: relationshipsWorkflowIdFor,
  tidy_up: maintenanceWorkflowIdFor,
  feedback_analysis: feedbackAnalysisWorkflowIdFor,
};

/** The id of the workflow of a managed automation of an AI index. */
export const managedWorkflowIdFor = (
  kind: ManagedAutomationKind,
  aiIndexId: string,
  spaceId: string
): string => WORKFLOW_ID_FOR[kind](aiIndexId, spaceId);

/** The managed automation a workflow id of an AI index is, if it is one. */
export const managedKindOfWorkflowId = (
  workflowId: string,
  aiIndexId: string,
  spaceId: string
): ManagedAutomationKind | undefined =>
  MANAGED_AUTOMATION_KINDS.find(
    (kind) => managedWorkflowIdFor(kind, aiIndexId, spaceId) === workflowId
  );
