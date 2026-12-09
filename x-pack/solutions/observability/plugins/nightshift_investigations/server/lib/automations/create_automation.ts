/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { i18n } from '@kbn/i18n';
import { badRequest } from '@hapi/boom';
import type { KibanaRequest } from '@kbn/core/server';
import type { SavedObjectsClientContract } from '@kbn/core-saved-objects-api-server';
import type { Logger } from '@kbn/logging';
import type { WorkflowsServerPluginSetup } from '@kbn/workflows-management-plugin/server';
import { NIGHTSHIFT_AUTOMATION_SO_TYPE } from '../../saved_objects/automation_saved_object';
import {
  assertValidWorkflowYaml,
  invalidWorkflowMessage,
} from '../../routes/automations/assert_valid_workflow_yaml';
import type { SlackChannelBindingChecker } from '../../types';
import { generateWorkflowYaml } from './generate_workflow_yaml';
import type { NightshiftAutomationAttributes } from './types';
import { validateScheduledAutomation } from './validate_scheduled_automation';
import { validateSlackChannelsBound } from './validate_slack_channels_bound';
import { validateThreadCompletion } from './validate_thread_completion';

const getCreateWorkflowFailedMessage = (message: string) =>
  i18n.translate('xpack.nightshiftInvestigations.automations.createWorkflowFailed', {
    defaultMessage: 'Failed to create backing workflow: {message}',
    values: { message },
  });

/**
 * Validates and stores an automation and its backing workflow, rolling the saved object back when
 * any later step fails. Shared by the create route and the assistant's propose tool so both keep
 * the two resources in sync the same way.
 */
export const createAutomationWithWorkflow = async ({
  attributes,
  request,
  spaceId,
  soClient,
  workflowsManagement,
  serviceAccountId,
  universalAlerts,
  slackChecker,
  logger,
}: {
  attributes: NightshiftAutomationAttributes;
  request: KibanaRequest;
  spaceId: string;
  soClient: Pick<SavedObjectsClientContract, 'create' | 'update' | 'delete'>;
  workflowsManagement: Pick<WorkflowsServerPluginSetup, 'management'>;
  serviceAccountId: string | undefined;
  universalAlerts: boolean;
  slackChecker: SlackChannelBindingChecker | undefined;
  logger: Logger;
}): Promise<{ id: string; workflowId: string }> => {
  validateScheduledAutomation(attributes);
  validateThreadCompletion(attributes);
  await validateSlackChannelsBound({ automation: attributes, request, checker: slackChecker });

  const created = await soClient.create<NightshiftAutomationAttributes>(
    NIGHTSHIFT_AUTOMATION_SO_TYPE,
    attributes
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
      universalAlerts,
    });
  } catch (err) {
    await removeAutomation();
    throw badRequest(getCreateWorkflowFailedMessage(err.message));
  }

  try {
    await assertValidWorkflowYaml({
      management: workflowsManagement.management,
      yaml,
      spaceId,
      request,
    });
  } catch (err) {
    await removeAutomation();
    throw err;
  }

  let workflow: Awaited<ReturnType<typeof workflowsManagement.management.createWorkflow>>;
  try {
    workflow = await workflowsManagement.management.createWorkflow({ yaml }, spaceId, request);
  } catch (err) {
    await removeAutomation();
    throw badRequest(getCreateWorkflowFailedMessage(err.message));
  }
  const workflowId = workflow.id;

  if (!workflow.valid) {
    const [soResult, workflowResult] = await Promise.allSettled([
      soClient.delete(NIGHTSHIFT_AUTOMATION_SO_TYPE, created.id),
      workflowsManagement.management.deleteWorkflows([workflowId], spaceId, request),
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
      await workflowsManagement.management.deleteWorkflows([workflowId], spaceId, request);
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

  return { id: created.id, workflowId };
};
