/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { i18n } from '@kbn/i18n';
import { SavedObjectsErrorHelpers, type SavedObject } from '@kbn/core/server';
import { badRequest, conflict, serverUnavailable } from '@hapi/boom';
import { z, lazySchema } from '@kbn/zod/v4';
import { DEFAULT_SPACE_ID } from '@kbn/core-spaces-common';
import { getUserDisplayName } from '@kbn/user-profile-components/server';
import { getWorkflowsManagementUnavailableMessage } from '../error_messages';
import { createNightshiftInvestigationsServerRoute } from '../create_server_route';
import { NIGHTSHIFT_AUTOMATION_SO_TYPE } from '../../saved_objects/automation_saved_object';
import {
  savedAutomationCompletionSchema,
  promptTemplateSchema,
} from '../../lib/automations/schemas';
import { generateWorkflowYaml } from '../../lib/automations/generate_workflow_yaml';
import { validateScheduledAutomation } from '../../lib/automations/validate_scheduled_automation';
import { validateSlackChannelsBound } from '../../lib/automations/validate_slack_channels_bound';
import { validateThreadCompletion } from '../../lib/automations/validate_thread_completion';
import type { NightshiftAutomationAttributes } from '../../lib/automations/types';
import { assertValidWorkflowYaml, invalidWorkflowMessage } from './assert_valid_workflow_yaml';
import { triggerRowSchema } from './trigger_row_schema';

const triggerSchema = z.object({
  rows: z.array(triggerRowSchema).min(1).max(100),
});

const executionSchema = z.object({
  promptTemplate: promptTemplateSchema.optional(),
  reasoningMode: z.enum(['investigate', 'observe']).optional(),
  agentId: z.string().max(512).optional(),
  connectorId: z.string().max(512).optional(),
});

const runtimeSchema = z.object({
  dailyDispatchLimit: z.number().int().min(1).optional(),
  timeoutSeconds: z.number().int().min(1).optional(),
  dedupeWindowSeconds: z.number().int().min(0).optional(),
  overlapPolicy: z.enum(['drop', 'cancel_in_progress', 'queue']).optional(),
});

const getCreateWorkflowFailedMessage = (message: string) =>
  i18n.translate('xpack.nightshiftInvestigations.automations.createWorkflowFailed', {
    defaultMessage: 'Failed to create backing workflow: {message}',
    values: { message },
  });

export const createAutomationRoute = createNightshiftInvestigationsServerRoute({
  endpoint: 'POST /internal/nightshift/automations',
  options: {
    access: 'internal',
    summary: 'Create an automation',
    description: 'Creates a nightshift automation and its backing workflow document.',
  },
  security: {
    authz: { requiredPrivileges: ['manage_nightshift'] },
  },
  params: lazySchema(() =>
    z.object({
      body: z.object({
        requestId: z.uuid().optional(),
        name: z.string().min(1).max(500),
        description: z.string().max(5000).optional(),
        tags: z.array(z.string().max(32)).max(50).optional(),
        isEnabled: z.boolean().optional(),
        automationType: z.enum(['custom', 'managed']).optional(),
        trigger: triggerSchema,
        execution: executionSchema,
        completions: z.array(savedAutomationCompletionSchema).max(10),
        runtime: runtimeSchema,
      }),
    })
  ),
  handler: async ({
    request,
    params,
    getAutomationsSoClient,
    getWorkflowsManagement,
    isUniversalAlertingAvailable,
    getSlackChannelBindingChecker,
    getInvestigatorServiceAccountService,
    notifyAutomationListening,
    context,
    logger,
  }) => {
    const workflowsManagement = getWorkflowsManagement();
    if (!workflowsManagement) {
      throw serverUnavailable(getWorkflowsManagementUnavailableMessage());
    }

    const coreContext = await context.core;
    const spaceId = coreContext.savedObjects.client.getCurrentNamespace() ?? DEFAULT_SPACE_ID;
    const soClient = getAutomationsSoClient(request, spaceId);
    const user = coreContext.security.authc.getCurrentUser();
    // Before any write: refuses callers who could not write the bound workflow.
    const serviceAccountId = await getInvestigatorServiceAccountService().resolveAutomationRunAs(
      request,
      spaceId
    );

    const now = new Date().toISOString();
    const attributes: NightshiftAutomationAttributes = {
      name: params.body.name,
      description: params.body.description,
      tags: params.body.tags,
      author: user ? getUserDisplayName(user) : undefined,
      automationType: params.body.automationType ?? 'custom',
      isEnabled: params.body.isEnabled ?? false,
      trigger: params.body.trigger,
      execution: params.body.execution,
      completions: params.body.completions,
      runtime: params.body.runtime,
      createdAt: now,
      updatedAt: now,
    };

    validateScheduledAutomation(attributes);
    validateThreadCompletion(attributes);
    await validateSlackChannelsBound({
      automation: attributes,
      request,
      checker: getSlackChannelBindingChecker(),
    });

    // A retry after a lost response must reuse the originally created workflow.
    const { requestId } = params.body;
    const id = requestId && `create-${requestId}`;
    let created: SavedObject<NightshiftAutomationAttributes>;
    try {
      created = await soClient.create<NightshiftAutomationAttributes>(
        NIGHTSHIFT_AUTOMATION_SO_TYPE,
        attributes,
        id ? { id } : {}
      );
    } catch (error) {
      if (!id || !SavedObjectsErrorHelpers.isConflictError(error)) throw error;
      const existing = await soClient.get<NightshiftAutomationAttributes>(
        NIGHTSHIFT_AUTOMATION_SO_TYPE,
        id
      );
      if (!existing.attributes.workflowId) {
        throw conflict(
          i18n.translate('xpack.nightshiftInvestigations.automations.creationPending', {
            defaultMessage:
              'The automation is waiting for its workflow. Try again, or repair it in Automations if the problem persists.',
          })
        );
      }
      return {
        id: existing.id,
        ...existing.attributes,
        workflowId: existing.attributes.workflowId,
      };
    }

    const removeAutomation = () =>
      soClient
        .delete(NIGHTSHIFT_AUTOMATION_SO_TYPE, created.id)
        .catch(() =>
          logger.warn(`Could not remove automation ${created.id} after a failed create`)
        );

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

    void notifyAutomationListening({
      request,
      spaceId,
      automationId: created.id,
      after: attributes,
    });

    return { id: created.id, ...attributes, workflowId };
  },
});
