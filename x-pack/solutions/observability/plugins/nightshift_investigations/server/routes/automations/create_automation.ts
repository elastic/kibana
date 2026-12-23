/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { serverUnavailable } from '@hapi/boom';
import { z, lazySchema } from '@kbn/zod/v4';
import { DEFAULT_SPACE_ID } from '@kbn/core-spaces-common';
import { getWorkflowsManagementUnavailableMessage } from '../error_messages';
import { createAutomation } from '../../lib/automations/create_automation';
import { createNightshiftInvestigationsServerRoute } from '../create_server_route';
import {
  savedAutomationCompletionSchema,
  promptTemplateSchema,
} from '../../lib/automations/schemas';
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

    return createAutomation({
      input: params.body,
      deps: {
        request,
        spaceId,
        user: coreContext.security.authc.getCurrentUser(),
        soClient: getAutomationsSoClient(request, spaceId),
        workflowsManagement,
        serviceAccountService: getInvestigatorServiceAccountService(),
        isUniversalAlertingAvailable,
        slackChannelBindingChecker: getSlackChannelBindingChecker(),
        notifyAutomationListening,
        logger,
      },
    });
  },
});
