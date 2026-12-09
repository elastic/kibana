/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { serverUnavailable } from '@hapi/boom';
import { z, lazySchema } from '@kbn/zod/v4';
import { DEFAULT_SPACE_ID } from '@kbn/core-spaces-common';
import { getUserDisplayName } from '@kbn/user-profile-components/server';
import { getWorkflowsManagementUnavailableMessage } from '../error_messages';
import { createNightshiftInvestigationsServerRoute } from '../create_server_route';
import {
  savedAutomationCompletionSchema,
  promptTemplateSchema,
} from '../../lib/automations/schemas';
import { createAutomationWithWorkflow } from '../../lib/automations/create_automation';
import type { NightshiftAutomationAttributes } from '../../lib/automations/types';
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
        name: z.string().min(1).max(500),
        description: z.string().max(5000).optional(),
        tags: z.array(z.string().max(32)).max(50).optional(),
        teams: z.array(z.string().max(256)).max(50).optional(),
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
      teams: params.body.teams,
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

    const { id, workflowId } = await createAutomationWithWorkflow({
      attributes,
      request,
      spaceId,
      soClient,
      workflowsManagement,
      serviceAccountId,
      universalAlerts: isUniversalAlertingAvailable(),
      slackChecker: getSlackChannelBindingChecker(),
      logger,
    });

    return { id, ...attributes, workflowId };
  },
});
