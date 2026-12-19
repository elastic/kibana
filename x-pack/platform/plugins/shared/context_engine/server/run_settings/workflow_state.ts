/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { KibanaRequest } from '@kbn/core/server';
import type { PluginScopedManagedWorkflowsApi } from '@kbn/workflows/server/types';
import type { AiIndexItem } from '../../common/http_api/ai_indices';
import type { RunSettingsWorkflowOwner } from '../../common/http_api/run_settings';
import {
  MANAGED_AUTOMATION_KINDS,
  minutesToInterval,
  type ManagedAutomationKind,
} from '../../common/run_settings_model';
import { parseIntervalMinutes } from '../../common/validation';
import { legacyTranscriptDreamingWorkflowIdFor } from '../dreaming/schedule';
import type { WorkflowEnablementApi } from '../feedback_analysis/schedule';
import { AUTOMATION_TEMPLATE_TAGS } from '../automation_templates/render';
import { managedKindOfWorkflowId, managedWorkflowIdFor } from './managed_automations';

/** What one automation of an AI index is now, as installed. */
export interface WorkflowObservation {
  workflowId: string;
  name: string;
  owner: RunSettingsWorkflowOwner;
  kind?: ManagedAutomationKind;
  scheduled: boolean;
  /** The interval it runs at; missing for a manual workflow. */
  intervalMinutes?: number;
  enabled: boolean;
  /** `false` for a workflow that is gone, unreadable or has an invalid definition. */
  valid: boolean;
}

/** What the caller may read of the workflows of an AI index. */
export interface WorkflowsAccess {
  /** Read the workflows that are not managed. */
  read: boolean;
  /** Read the managed workflows. */
  readManaged: boolean;
}

const TEMPLATE_TAGS: ReadonlySet<string> = new Set(Object.values(AUTOMATION_TEMPLATE_TAGS));

const scheduledIntervalOf = (
  triggers: Array<{ type: string; with?: { every?: string } }> | undefined
): { scheduled: boolean; intervalMinutes?: number } => {
  const scheduled = triggers?.find(({ type }) => type === 'scheduled');
  if (!scheduled) {
    return { scheduled: false };
  }
  const minutes = scheduled.with?.every ? parseIntervalMinutes(scheduled.with.every) : undefined;
  return { scheduled: true, ...(minutes !== undefined && { intervalMinutes: minutes }) };
};

const INTERVAL_VALUE_KEY: Record<ManagedAutomationKind, string> = {
  dreaming: 'intervalMinutes',
  relationships: 'intervalMinutes',
  tidy_up: 'maintenanceIntervalMinutes',
  feedback_analysis: 'intervalMinutes',
};

/**
 * Reads every automation of an AI index as installed: the managed ones that are installed, and
 * each attached workflow that is not managed by Context Engine.
 */
export const observeWorkflows = async ({
  aiIndex,
  spaceId,
  request,
  client,
  workflowsManagement,
}: {
  aiIndex: AiIndexItem;
  spaceId: string;
  request: KibanaRequest;
  client: Pick<PluginScopedManagedWorkflowsApi, 'getInstalledWorkflowState'>;
  workflowsManagement: Pick<WorkflowEnablementApi, 'getWorkflow'> | undefined;
}): Promise<WorkflowObservation[]> => {
  const observations: WorkflowObservation[] = [];
  const readDetail = async (workflowId: string) => {
    try {
      return (await workflowsManagement?.getWorkflow(workflowId, spaceId, request)) ?? null;
    } catch {
      return null;
    }
  };

  const managed = await Promise.all(
    MANAGED_AUTOMATION_KINDS.map(async (kind) => {
      const workflowId = managedWorkflowIdFor(kind, aiIndex.id, spaceId);
      const state = await client.getInstalledWorkflowState(workflowId, spaceId);
      if (!state) {
        return undefined;
      }
      const stored = (state.templateValues as Record<string, unknown> | null)?.[
        INTERVAL_VALUE_KEY[kind]
      ];
      const detail = await readDetail(workflowId);
      const observation: WorkflowObservation = {
        workflowId,
        name: detail?.name ?? workflowId,
        owner: 'managed',
        kind,
        scheduled: true,
        ...(typeof stored === 'number' && { intervalMinutes: stored }),
        enabled: detail?.enabled === true,
        valid: detail !== null && detail.valid !== false,
      };
      return observation;
    })
  );
  observations.push(...managed.filter((observation) => observation !== undefined));

  const legacyTranscriptDreaming = legacyTranscriptDreamingWorkflowIdFor(aiIndex.id, spaceId);
  const attached = aiIndex.automations.filter(
    ({ type, value }) =>
      type === 'workflow' &&
      value !== legacyTranscriptDreaming &&
      managedKindOfWorkflowId(value, aiIndex.id, spaceId) === undefined
  );
  const others = await Promise.all(
    attached.map(async ({ value: workflowId }) => {
      const detail = await readDetail(workflowId);
      if (!detail) {
        const missing: WorkflowObservation = {
          workflowId,
          name: workflowId,
          owner: 'custom',
          scheduled: false,
          enabled: false,
          valid: false,
        };
        return missing;
      }
      const isTemplate = detail.definition?.tags?.some((tag) => TEMPLATE_TAGS.has(tag)) === true;
      const { scheduled, intervalMinutes } = scheduledIntervalOf(detail.definition?.triggers);
      const observation: WorkflowObservation = {
        workflowId,
        name: detail.name ?? workflowId,
        owner: isTemplate ? 'template' : 'custom',
        scheduled,
        ...(intervalMinutes !== undefined && { intervalMinutes }),
        enabled: detail.enabled === true,
        valid: detail.valid !== false,
      };
      return observation;
    })
  );
  observations.push(...others);
  return observations;
};

/** The interval text of an observed workflow, if it has one. */
export const intervalOfObservation = ({
  intervalMinutes,
}: Pick<WorkflowObservation, 'intervalMinutes'>): string | undefined =>
  intervalMinutes === undefined ? undefined : minutesToInterval(intervalMinutes);

/**
 * What a caller may see of what {@link observeWorkflows} read. The server reads every workflow as
 * itself to decide what to change; this only shapes what goes back in the response. Without the
 * privilege to read workflows the others are left out, and without the one to read managed
 * workflows the document says whether the managed ones run.
 */
export const restrictObservations = (
  observations: readonly WorkflowObservation[],
  access: WorkflowsAccess | undefined,
  { paused }: { paused: boolean }
): WorkflowObservation[] => {
  if (!access) {
    return [...observations];
  }
  return observations.flatMap((observation) => {
    if (observation.owner !== 'managed') {
      return access.read ? [observation] : [];
    }
    return [
      access.readManaged
        ? observation
        : { ...observation, name: observation.workflowId, enabled: !paused, valid: true },
    ];
  });
};
