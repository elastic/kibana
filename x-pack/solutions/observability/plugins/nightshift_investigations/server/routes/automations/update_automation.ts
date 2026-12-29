/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { i18n } from '@kbn/i18n';
import { badRequest, serverUnavailable } from '@hapi/boom';
import { z, lazySchema } from '@kbn/zod/v4';
import { DEFAULT_SPACE_ID } from '@kbn/core-spaces-common';
import { WorkflowNotFoundError } from '@kbn/workflows/common/errors';
import {
  getBackingWorkflowMissingMessage,
  getWorkflowsManagementUnavailableMessage,
} from '../error_messages';
import { createNightshiftInvestigationsServerRoute } from '../create_server_route';
import { NIGHTSHIFT_AUTOMATION_SO_TYPE } from '../../saved_objects/automation_saved_object';
import {
  automationCompletionSchema,
  savedAutomationCompletionSchema,
  promptTemplateSchema,
} from '../../lib/automations/schemas';
import { generateWorkflowYaml } from '../../lib/automations/generate_workflow_yaml';
import { validateScheduledAutomation } from '../../lib/automations/validate_scheduled_automation';
import { isElasticAppSlackChannelCompletion } from '../../lib/automations/slack_completion';
import { validateSlackChannelsBound } from '../../lib/automations/validate_slack_channels_bound';
import { validateThreadCompletion } from '../../lib/automations/validate_thread_completion';
import type { NightshiftAutomationAttributes } from '../../lib/automations/types';
import { assertValidWorkflowYaml } from './assert_valid_workflow_yaml';
import { triggerRowSchema } from './trigger_row_schema';
import { validateSlackMessageFilters } from '../../lib/automations/slack_message_filter';

const applyChanges = <T extends object>(
  current: T,
  changes: { [K in keyof T]?: T[K] | null }
): T => {
  const updated = { ...current };
  Object.entries(changes).forEach(([key, value]) => {
    if (value !== undefined) Object.assign(updated, { [key]: value ?? undefined });
  });
  return updated;
};

const getUpdateWorkflowFailedMessage = (message: string) =>
  i18n.translate('xpack.nightshiftInvestigations.automations.updateWorkflowFailed', {
    defaultMessage: 'Failed to update backing workflow: {message}',
    values: { message },
  });

export const updateAutomationRoute = createNightshiftInvestigationsServerRoute({
  endpoint: 'PUT /internal/nightshift/automations/{id}',
  options: {
    access: 'internal',
    summary: 'Update an automation',
    description: 'Updates a nightshift automation and regenerates its backing workflow document.',
  },
  security: {
    authz: { requiredPrivileges: ['manage_nightshift'] },
  },
  params: lazySchema(() =>
    z.object({
      path: z.object({ id: z.string().min(1).max(512) }),
      body: z.object({
        name: z.string().min(1).max(500).optional(),
        description: z.string().max(5000).nullable().optional(),
        tags: z.array(z.string().max(32)).max(50).optional(),
        isEnabled: z.boolean().optional(),
        trigger: z.object({ rows: z.array(triggerRowSchema).min(1).max(100) }).optional(),
        execution: z
          .object({
            promptTemplate: promptTemplateSchema.nullable().optional(),
            reasoningMode: z.enum(['investigate', 'observe']).optional(),
            agentId: z.string().max(512).optional(),
            connectorId: z.string().max(512).optional(),
          })
          .optional(),
        completions: z.array(savedAutomationCompletionSchema).max(10).optional(),
        runtime: z
          .object({
            dailyDispatchLimit: z.number().int().min(1).nullable().optional(),
            timeoutSeconds: z.number().int().min(1).optional(),
            dedupeWindowSeconds: z.number().int().min(0).optional(),
            overlapPolicy: z.enum(['drop', 'cancel_in_progress', 'queue']).optional(),
          })
          .optional(),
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
  }) => {
    const workflowsManagement = getWorkflowsManagement();
    if (!workflowsManagement) {
      throw serverUnavailable(getWorkflowsManagementUnavailableMessage());
    }

    const spaceId =
      (await context.core).savedObjects.client.getCurrentNamespace() ?? DEFAULT_SPACE_ID;
    const soClient = getAutomationsSoClient(request, spaceId);
    // Before any write: refuses callers who could not write the bound workflow.
    const serviceAccountId = await getInvestigatorServiceAccountService().resolveAutomationRunAs(
      request,
      spaceId
    );

    const existing = await soClient.get<NightshiftAutomationAttributes>(
      NIGHTSHIFT_AUTOMATION_SO_TYPE,
      params.path.id
    );
    const { body } = params;
    const pauseOnly = body.isEnabled === false && Object.keys(body).length === 1;
    const merged: NightshiftAutomationAttributes = {
      ...applyChanges(existing.attributes, {
        name: body.name,
        description: body.description,
        tags: body.tags,
        isEnabled: body.isEnabled,
        trigger: body.trigger,
        completions: body.completions,
      }),
      execution: applyChanges(existing.attributes.execution, body.execution ?? {}),
      runtime: applyChanges(existing.attributes.runtime, body.runtime ?? {}),
      updatedAt: new Date().toISOString(),
    };

    if (!pauseOnly) {
      const isBeingEnabled = body.isEnabled === true && !existing.attributes.isEnabled;
      const completions = z
        .array(isBeingEnabled ? savedAutomationCompletionSchema : automationCompletionSchema)
        .max(10)
        .safeParse(merged.completions);
      if (!completions.success) throw badRequest(completions.error.message);
      merged.completions = completions.data;
      validateScheduledAutomation(merged);
      if (body.completions !== undefined || body.trigger !== undefined || isBeingEnabled) {
        validateThreadCompletion(merged);
        validateSlackMessageFilters(merged);
        await validateSlackChannelsBound({
          automation: merged,
          request,
          checker: getSlackChannelBindingChecker(),
          storedDestinations: new Set(
            existing.attributes.completions
              .filter(isElasticAppSlackChannelCompletion)
              .flatMap(({ destination }) => (destination ? [destination.trim()] : []))
          ),
        });
      }
    }

    // Update the workflow first — if it fails, the SO is left unchanged so reads stay consistent.
    if (existing.attributes.workflowId) {
      const { workflowId } = existing.attributes;
      const { management } = workflowsManagement;
      let yaml: string | undefined;
      try {
        yaml = pauseOnly
          ? undefined
          : generateWorkflowYaml({
              automationId: params.path.id,
              automation: merged,
              serviceAccountId,
              universalAlerts: isUniversalAlertingAvailable(),
            });
      } catch (err) {
        throw badRequest(getUpdateWorkflowFailedMessage(err.message));
      }
      if (yaml) await assertValidWorkflowYaml({ management, yaml, spaceId, request });
      try {
        const result = await management.updateWorkflow(
          workflowId,
          yaml ? { yaml } : { enabled: false },
          spaceId,
          request
        );
        if (yaml && !result.valid) throw new Error(result.validationErrors.join(', '));
      } catch (err) {
        if (err instanceof WorkflowNotFoundError) {
          if (!pauseOnly) {
            throw badRequest(
              i18n.translate('xpack.nightshiftInvestigations.automations.backingWorkflowDeleted', {
                defaultMessage:
                  'The backing workflow was deleted. Open the automation and use Repair.',
              })
            );
          }
        } else {
          throw badRequest(getUpdateWorkflowFailedMessage(err.message));
        }
      }
    } else if (!pauseOnly) {
      throw badRequest(getBackingWorkflowMissingMessage());
    }

    await soClient.update<NightshiftAutomationAttributes>(
      NIGHTSHIFT_AUTOMATION_SO_TYPE,
      params.path.id,
      merged,
      { mergeAttributes: false, ...(existing.version ? { version: existing.version } : {}) }
    );

    void notifyAutomationListening({
      request,
      spaceId,
      automationId: params.path.id,
      before: existing.attributes,
      after: merged,
    });

    return { id: params.path.id, ...merged };
  },
});
