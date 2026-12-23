/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { i18n } from '@kbn/i18n';
import { badRequest } from '@hapi/boom';
import type { KibanaRequest } from '@kbn/core-http-server';
import type { AuthenticatedUser, Logger, SavedObjectsClientContract } from '@kbn/core/server';
import type { WorkflowsServerPluginSetup } from '@kbn/workflows-management-plugin/server';
import { getUserDisplayName } from '@kbn/user-profile-components/server';
import { NIGHTSHIFT_AUTOMATION_SO_TYPE } from '../../saved_objects/automation_saved_object';
import { assertValidWorkflowYaml, invalidWorkflowMessage } from './assert_valid_workflow_yaml';
import type { SlackChannelBindingChecker } from '../../types';
import type { InvestigatorServiceAccountService } from '../service_account/investigator_service_account';
import { generateWorkflowYaml } from './generate_workflow_yaml';
import type { NotifyAutomationListening } from './notify_automation_listening';
import type { NightshiftAutomationAttributes } from './types';
import { validateScheduledAutomation } from './validate_scheduled_automation';
import { validateSlackChannelsBound } from './validate_slack_channels_bound';
import { validateThreadCompletion } from './validate_thread_completion';

const getCreateWorkflowFailedMessage = (message: string) =>
  i18n.translate('xpack.nightshiftInvestigations.automations.createWorkflowFailed', {
    defaultMessage: 'Failed to create backing workflow: {message}',
    values: { message },
  });

export type CreateAutomationInput = Pick<
  NightshiftAutomationAttributes,
  'name' | 'description' | 'tags' | 'trigger' | 'execution' | 'completions' | 'runtime'
> &
  Partial<Pick<NightshiftAutomationAttributes, 'automationType' | 'isEnabled'>>;

export interface CreateAutomationDeps {
  request: KibanaRequest;
  spaceId: string;
  user: AuthenticatedUser | null;
  soClient: SavedObjectsClientContract;
  workflowsManagement: WorkflowsServerPluginSetup;
  serviceAccountService: Pick<InvestigatorServiceAccountService, 'resolveAutomationRunAs'>;
  isUniversalAlertingAvailable: () => boolean;
  slackChannelBindingChecker: SlackChannelBindingChecker | undefined;
  notifyAutomationListening: NotifyAutomationListening;
  logger: Logger;
}

/**
 * Creates an automation and its backing workflow. With `id`, the saved object is created under
 * that id and a conflict error is thrown when it already exists.
 */
export const createAutomation = async ({
  input,
  id,
  deps: {
    request,
    spaceId,
    user,
    soClient,
    workflowsManagement,
    serviceAccountService,
    isUniversalAlertingAvailable,
    slackChannelBindingChecker,
    notifyAutomationListening,
    logger,
  },
}: {
  input: CreateAutomationInput;
  id?: string;
  deps: CreateAutomationDeps;
}) => {
  const { management } = workflowsManagement;
  // Before any write: refuses callers who could not write the bound workflow.
  const serviceAccountId = await serviceAccountService.resolveAutomationRunAs(request, spaceId);

  const now = new Date().toISOString();
  const attributes: NightshiftAutomationAttributes = {
    name: input.name,
    description: input.description,
    tags: input.tags,
    author: user ? getUserDisplayName(user) : undefined,
    automationType: input.automationType ?? 'custom',
    isEnabled: input.isEnabled ?? false,
    trigger: input.trigger,
    execution: input.execution,
    completions: input.completions,
    runtime: input.runtime,
    createdAt: now,
    updatedAt: now,
  };

  validateScheduledAutomation(attributes);
  validateThreadCompletion(attributes);
  await validateSlackChannelsBound({
    automation: attributes,
    request,
    checker: slackChannelBindingChecker,
  });

  const created = await soClient.create<NightshiftAutomationAttributes>(
    NIGHTSHIFT_AUTOMATION_SO_TYPE,
    attributes,
    ...(id ? [{ id, overwrite: false }] : [])
  );

  const removeAutomation = () =>
    soClient
      .delete(NIGHTSHIFT_AUTOMATION_SO_TYPE, created.id)
      .catch(() => logger.warn(`Could not remove automation ${created.id} after a failed create`));

  let yaml: string;
  try {
    yaml = generateWorkflowYaml({
      automationId: created.id,
      automation: attributes,
      serviceAccountId,
      universalAlerts: isUniversalAlertingAvailable(),
    });
  } catch (err) {
    await removeAutomation();
    throw badRequest(getCreateWorkflowFailedMessage(err.message));
  }

  try {
    await assertValidWorkflowYaml({
      management,
      yaml,
      spaceId,
      request,
    });
  } catch (err) {
    await removeAutomation();
    throw err;
  }

  let workflow: Awaited<ReturnType<typeof management.createWorkflow>>;
  try {
    workflow = await management.createWorkflow({ yaml }, spaceId, request);
  } catch (err) {
    await removeAutomation();
    throw badRequest(getCreateWorkflowFailedMessage(err.message));
  }
  const workflowId = workflow.id;

  if (!workflow.valid) {
    const [soResult, workflowResult] = await Promise.allSettled([
      soClient.delete(NIGHTSHIFT_AUTOMATION_SO_TYPE, created.id),
      management.deleteWorkflows([workflowId], spaceId, request),
    ]);
    if (soResult.status === 'rejected') {
      logger.warn(`Could not remove automation ${created.id} after its workflow was invalid`);
    }
    if (workflowResult.status === 'rejected' || workflowResult.value.failures.length > 0) {
      logger.warn(`Could not remove invalid workflow ${workflowId} in space ${spaceId}`);
    }
    throw badRequest(invalidWorkflowMessage());
  }

  try {
    await soClient.update<NightshiftAutomationAttributes>(
      NIGHTSHIFT_AUTOMATION_SO_TYPE,
      created.id,
      { workflowId }
    );
  } catch (err) {
    // SO link failed — delete the workflow so the two resources stay in sync.
    try {
      await management.deleteWorkflows([workflowId], spaceId, request);
    } catch {
      // Best-effort cleanup; the SO will have no workflowId so the automation is inert.
    }
    await soClient.delete(NIGHTSHIFT_AUTOMATION_SO_TYPE, created.id);
    throw badRequest(
      i18n.translate('xpack.nightshiftInvestigations.automations.linkWorkflowFailed', {
        defaultMessage: 'Failed to link workflow to automation: {message}',
        values: { message: err.message },
      })
    );
  }

  void notifyAutomationListening({
    request,
    spaceId,
    automationId: created.id,
    after: attributes,
  });

  return { id: created.id, ...attributes, workflowId };
};
