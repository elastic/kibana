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
import {
  EVIDENCE_SOURCES,
  MAX_NAME_LENGTH,
  MAX_SUMMARY_LENGTH,
  inferEvidenceSourceFromUrl,
  normalizeEvidenceSource,
} from '../../../common/ownership';
import type { OwnershipClient } from '../../ownership/ownership_client';
import { agentFromRunContext, conversationLearnedIn } from '../../lib/conversation_learned_in';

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
    evidence_source: z
      .string()
      .max(50)
      .optional()
      .describe(
        `Required (without it nothing is reported). The system where you actually read the fact: ${Object.keys(
          EVIDENCE_SOURCES
        )
          .slice(0, 8)
          .join(', ')}. Never your own name or "nightshift-agent". An id we do not know is ignored.`
      ),
    summary: z
      .string()
      .max(MAX_SUMMARY_LENGTH)
      .optional()
      .describe('What you saw, in under 120 characters, e.g. "services.yaml lists Risk as owner".'),
    evidence: z
      .string()
      .max(500)
      .optional()
      .describe(
        'A short quote of what you read in that system, for the person who decides. Required for github, pagerduty and rootly.'
      ),
    url: z
      .string()
      .max(500)
      .optional()
      .describe(
        'Required (https) for github, pagerduty and rootly, and whenever the system has a web page: the https link to the exact page, file or message you read (a CODEOWNERS file, a PagerDuty service, a Rootly team, a Slack message). Shown as "Open in <system>".'
      ),
  })
);

/** Systems with a web page for each thing read: a report from them must link to it. */
const LINKED_SYSTEMS = ['github', 'pagerduty', 'rootly'];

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
  description: `Report what you saw about a team or service, for a person to accept. It can only report: it cannot accept, change an accepted value, dismiss or merge. Use it when a source you read (PagerDuty, Rootly, GitHub, Slack, telemetry) names the team that owns a service, a team's Slack channel, email or PagerDuty service, or a service's kind or telemetry names. Report only what you read in a source during this run, never from memory. Always include evidence_source (the system where you read it, such as github or rootly, never your own name), the url of the exact page, a short summary and a quote as evidence; make one report per source. Who reported it is added for you. If the conversation says a person set a value, leave it alone. The result says whether it became a suggestion, agreed with what is accepted (unchanged), or was ignored because a person dismissed it before.`,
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
  handler: async (
    { entity, name, field, value, evidence, evidence_source: evidenceSource, summary, url },
    context
  ) => {
    const ownership = getOwnership();
    if (!ownership) {
      return {
        results: [
          createErrorResult({ message: 'Teams and services are not available.', metadata: {} }),
        ],
      };
    }
    // The conversation calling the tool is where this was learned: an investigation when it runs
    // on the investigation agent, else a chat.
    // A link names its system when the agent did not (or named one we do not know).
    const system = normalizeEvidenceSource(evidenceSource) ?? inferEvidenceSourceFromUrl(url);
    if (!system) {
      return {
        results: [
          createErrorResult({
            message: `evidence_source is required: the system where you read this (${Object.keys(
              EVIDENCE_SOURCES
            )
              .slice(0, 8)
              .join(', ')}). Nothing was reported.`,
            metadata: { entity, name },
          }),
        ],
      };
    }
    // GitHub, PagerDuty and Rootly all have a page for what was read: the person who decides must
    // be able to open it, and read what it said.
    if (LINKED_SYSTEMS.includes(system)) {
      const missing = [
        url && /^https:\/\//i.test(url)
          ? undefined
          : 'url (the https link to the exact page or file)',
        evidence?.trim() ? undefined : 'evidence (a short quote of what you read)',
      ].filter(Boolean);
      if (missing.length > 0) {
        return {
          results: [
            createErrorResult({
              message: `A report from ${system} needs ${missing.join(' and ')}. Read the page again, add it and report once more. Nothing was reported.`,
              metadata: { entity, name },
            }),
          ],
        };
      }
    }
    const agent = agentFromRunContext(context.runContext?.stack);
    const learnedIn = agent?.conversationId
      ? conversationLearnedIn({ agentId: agent.agentId, conversationId: agent.conversationId })
      : undefined;
    try {
      const result = await ownership.observe(
        context.request,
        {
          entity,
          name,
          field,
          value,
          evidence,
          evidence_source: system,
          ...(url && /^https?:\/\//i.test(url) ? { url } : {}),
          summary,
          source: OWNERSHIP_REPORT_SOURCE,
        },
        learnedIn ? { learnedIn } : undefined
      );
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
