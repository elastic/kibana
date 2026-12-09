/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { z, lazySchema } from '@kbn/zod/v4';
import type { KibanaRequest } from '@kbn/core/server';
import type { SavedObjectsClientContract } from '@kbn/core-saved-objects-api-server';
import type { Logger } from '@kbn/logging';
import { ALERT_SEVERITY_VALUES } from '@kbn/rule-data-utils';
import { ToolType } from '@kbn/agent-builder-common';
import { ToolResultType } from '@kbn/agent-builder-common/tools/tool_result';
import type { BuiltinToolDefinition } from '@kbn/agent-builder-server';
import { createErrorResult } from '@kbn/agent-builder-server';
import { MAX_NAME_LENGTH } from '../../../common/ownership';
import {
  EXTERNAL_ALERT_SOURCE,
  MAX_AUTOMATION_INSTRUCTIONS_LENGTH,
} from '../../../common/automation_limits';
import type { OwnershipClient } from '../../ownership/ownership_client';
import { createAutomationWithWorkflow } from '../../lib/automations/create_automation';
import { AUTOMATION_LIST_FIND_OPTIONS } from '../../routes/automations/list_automations';
import type {
  NightshiftAutomationAttributes,
  NightshiftTriggerRow,
} from '../../lib/automations/types';
import type { SlackChannelBindingChecker } from '../../types';
import type { GetWorkflowsManagement } from '../../routes/types';
import type { InvestigatorServiceAccountService } from '../../lib/service_account/investigator_service_account';
import { resolveTeamSlug } from '../automations_list/tool';

// DEMO ONLY: lets the Nightshift assistant create a disabled automation for a person to review.
export const AUTOMATIONS_PROPOSE_TOOL_ID = 'platform.nightshift.automations.propose';

export const AGENT_SUGGESTED_TAG = 'agent-suggested';
const ASSISTANT_AUTHOR = 'Nightshift Assistant';

const triggerSchema = z.discriminatedUnion('kind', [
  z.object({
    kind: z.literal('alert'),
    ruleNameContains: z
      .string()
      .max(200)
      .optional()
      .describe('Fires for alerts whose rule name contains this text, e.g. a service name.'),
    severities: z.array(z.enum(ALERT_SEVERITY_VALUES)).max(ALERT_SEVERITY_VALUES.length).optional(),
    externalOnly: z
      .boolean()
      .optional()
      .describe('Only alerts from external systems such as PagerDuty or Rootly.'),
  }),
  z.object({
    kind: z.literal('schedule'),
    schedulePreset: z.enum(['hourly', 'daily', 'weekly']),
    time: z
      .string()
      .regex(/^([01]\d|2[0-3]):[0-5]\d$/)
      .optional()
      .describe('HH:MM, for daily and weekly. Defaults to 09:00.'),
    daysOfWeek: z
      .array(z.number().int().min(0).max(6))
      .min(1)
      .max(7)
      .optional()
      .describe('0 is Sunday. For weekly. Defaults to Monday.'),
    timezone: z.string().max(100).optional(),
  }),
]);

const automationsProposeSchema = lazySchema(() =>
  z.object({
    name: z.string().min(1).max(200).describe('Short, specific name.'),
    description: z.string().max(1000).optional(),
    team: z.string().min(1).max(MAX_NAME_LENGTH).describe('A known team, by name or slug.'),
    trigger: triggerSchema,
    instructions: z
      .string()
      .min(1)
      .max(MAX_AUTOMATION_INSTRUCTIONS_LENGTH)
      .describe('What the automation should investigate, in a few sentences.'),
  })
);

type Trigger = z.infer<typeof triggerSchema>;

const toTriggerRow = (trigger: Trigger): NightshiftTriggerRow => {
  if (trigger.kind === 'alert') {
    return {
      kind: 'alert',
      ...(trigger.ruleNameContains
        ? { ruleNamePattern: trigger.ruleNameContains, ruleNameMatchMode: 'substring' as const }
        : {}),
      ...(trigger.severities?.length ? { severities: trigger.severities } : {}),
      ...(trigger.externalOnly
        ? { alertSources: [EXTERNAL_ALERT_SOURCE], alertSourceMode: 'include' as const }
        : {}),
    };
  }
  const { schedulePreset, time = '09:00', timezone } = trigger;
  if (schedulePreset === 'hourly') {
    return { kind: 'schedule', schedulePreset, ...(timezone ? { timezone } : {}) };
  }
  return schedulePreset === 'daily'
    ? { kind: 'schedule', schedulePreset, time, ...(timezone ? { timezone } : {}) }
    : {
        kind: 'schedule',
        schedulePreset,
        time,
        daysOfWeek: trigger.daysOfWeek ?? [1],
        ...(timezone ? { timezone } : {}),
      };
};

const fail = (message: string) => ({
  results: [createErrorResult({ message, metadata: {} })],
});

/**
 * Creates one automation for a known team, always disabled and tagged agent-suggested, for the
 * person to review on the Automations page. It never enables, edits or deletes anything.
 */
export const createAutomationsProposeTool = ({
  getOwnership,
  getAutomationsSoClient,
  getWorkflowsManagement,
  getSpaceId,
  getInvestigatorServiceAccountService,
  isUniversalAlertingAvailable,
  getSlackChannelBindingChecker,
  logger,
}: {
  getOwnership: () => OwnershipClient | undefined;
  getAutomationsSoClient: (request: KibanaRequest, spaceId: string) => SavedObjectsClientContract;
  getWorkflowsManagement: GetWorkflowsManagement;
  getSpaceId: (request: KibanaRequest) => string;
  getInvestigatorServiceAccountService: () => InvestigatorServiceAccountService;
  isUniversalAlertingAvailable: () => boolean;
  getSlackChannelBindingChecker: () => SlackChannelBindingChecker | undefined;
  logger: Logger;
}): BuiltinToolDefinition<typeof automationsProposeSchema> => ({
  id: AUTOMATIONS_PROPOSE_TOOL_ID,
  type: ToolType.builtin,
  description:
    'Propose one automation for a known team. It is created DISABLED and tagged agent-suggested, for the person to review and enable on the Automations page; this tool never enables, edits or deletes anything. Use it only after the person agreed to the automation. Returns its id and the page path. Fails on an unknown team or a name an automation of the team already has.',
  tags: ['investigation', 'automations'],
  schema: automationsProposeSchema,
  annotations: {
    title: 'Propose a disabled automation',
    readOnlyHint: false,
    destructiveHint: false,
    idempotentHint: false,
    openWorldHint: false,
  },
  excludeFromMcp: true,
  handler: async ({ name, description, team, trigger, instructions }, { request }) => {
    try {
      const ownership = getOwnership();
      if (!ownership) return fail('Teams and services are not available.');
      const resolved = await resolveTeamSlug(ownership, request, team);
      if (!resolved.known) {
        return fail(
          `No known team "${team}". Known teams: ${resolved.knownNames.join(', ') || 'none'}.`
        );
      }
      const workflowsManagement = getWorkflowsManagement();
      if (!workflowsManagement) return fail('Workflows are not available.');

      const spaceId = getSpaceId(request);
      const soClient = getAutomationsSoClient(request, spaceId);
      const existing = await soClient.find<NightshiftAutomationAttributes>(
        AUTOMATION_LIST_FIND_OPTIONS
      );
      const wanted = name.trim().toLowerCase();
      const duplicate = existing.saved_objects.find(
        ({ attributes }) =>
          (attributes.teams ?? []).includes(resolved.slug) &&
          attributes.name.trim().toLowerCase() === wanted
      );
      if (duplicate) {
        return fail(`The team already has an automation named "${duplicate.attributes.name}".`);
      }

      const serviceAccountId = await getInvestigatorServiceAccountService().resolveAutomationRunAs(
        request,
        spaceId
      );
      const now = new Date().toISOString();
      const attributes: NightshiftAutomationAttributes = {
        name: name.trim(),
        description,
        tags: [AGENT_SUGGESTED_TAG],
        teams: [resolved.slug],
        author: ASSISTANT_AUTHOR,
        automationType: 'custom',
        isEnabled: false,
        trigger: { rows: [toTriggerRow(trigger)] },
        execution: { promptTemplate: instructions, reasoningMode: 'investigate' },
        completions: [],
        runtime: { dailyDispatchLimit: 20 },
        createdAt: now,
        updatedAt: now,
      };
      const { id } = await createAutomationWithWorkflow({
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
      return {
        results: [
          {
            type: ToolResultType.other,
            data: {
              id,
              name: attributes.name,
              enabled: false,
              team: resolved.slug,
              path: `/app/nightshift/automations?team=${encodeURIComponent(resolved.slug)}`,
              note: 'Created disabled for the person to review. Do not claim it is running.',
            },
          },
        ],
      };
    } catch (error) {
      return fail(error instanceof Error ? error.message : 'Could not create the automation.');
    }
  },
});
