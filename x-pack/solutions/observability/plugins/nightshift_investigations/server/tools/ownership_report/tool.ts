/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { z, lazySchema } from '@kbn/zod/v4';
import { ToolType } from '@kbn/agent-builder-common';
import { ToolResultType } from '@kbn/agent-builder-common/tools/tool_result';
import type { BuiltinToolDefinition } from '@kbn/agent-builder-server';
import { createErrorResult } from '@kbn/agent-builder-server';
import { MAX_NAME_LENGTH } from '../../../common/ownership';
import type { OwnershipClient } from '../../ownership/ownership_client';

export const OWNERSHIP_REPORT_TOOL_ID = 'platform.nightshift.ownership.report';

/** The source label an agent's observations carry. */
export const OWNERSHIP_REPORT_SOURCE = 'nightshift-agent';

const ownershipReportSchema = lazySchema(() =>
  z.object({
    entity: z.enum(['team', 'service']).describe('What you saw something about.'),
    name: z
      .string()
      .min(1)
      .max(MAX_NAME_LENGTH)
      .describe('The team or service as the source names it. Never invent one.'),
    field: z
      .string()
      .max(50)
      .optional()
      .describe(
        'Team: slack_channel, email, pagerduty, fallback_team. Service: owner (the value is the team), kind, telemetry_names. Omit to say only that it exists.'
      ),
    value: z
      .string()
      .max(MAX_NAME_LENGTH)
      .optional()
      .describe('What the source says the field is.'),
    evidence: z
      .string()
      .max(500)
      .optional()
      .describe('Where you read it, quoting the source, for the person who decides.'),
  })
);

/**
 * Lets a Nightshift agent say what it saw about a team or service. It only calls the observations
 * service, so the most it can cause is a suggestion: it cannot accept, edit an accepted value,
 * dismiss or merge anything.
 */
export const createOwnershipReportTool = ({
  getOwnership,
}: {
  getOwnership: () => OwnershipClient | undefined;
}): BuiltinToolDefinition<typeof ownershipReportSchema> => ({
  id: OWNERSHIP_REPORT_TOOL_ID,
  type: ToolType.builtin,
  description: `Report what you saw about a team or service, for a person to accept. It can only report: it cannot accept, change an accepted value, dismiss or merge. Use it when a source you read (PagerDuty, Rootly, GitHub, Slack, telemetry) names the team that owns a service, a team's Slack channel, email or PagerDuty service, or a service's kind or telemetry names. Always include the evidence. If the conversation says a person set a value, leave it alone. The result says whether it became a suggestion, agreed with what is accepted (unchanged), or was ignored because a person dismissed it before.`,
  tags: ['investigation', 'ownership'],
  schema: ownershipReportSchema,
  annotations: {
    title: 'Report a team or service',
    readOnlyHint: false,
    destructiveHint: false,
    idempotentHint: true,
    openWorldHint: false,
  },
  excludeFromMcp: true,
  handler: async ({ entity, name, field, value, evidence }, context) => {
    const ownership = getOwnership();
    if (!ownership) {
      return {
        results: [
          createErrorResult({ message: 'Teams and services are not available.', metadata: {} }),
        ],
      };
    }
    try {
      const result = await ownership.observe(context.request, {
        entity,
        name,
        field,
        value,
        evidence,
        source: OWNERSHIP_REPORT_SOURCE,
      });
      return { results: [{ type: ToolResultType.other, data: result }] };
    } catch (error) {
      return {
        results: [
          createErrorResult({
            message: error instanceof Error ? error.message : 'Could not report it.',
            metadata: { entity, name },
          }),
        ],
      };
    }
  },
});
