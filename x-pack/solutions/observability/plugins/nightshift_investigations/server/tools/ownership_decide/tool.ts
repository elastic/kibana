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
import { MAX_NAME_LENGTH, teamSlug } from '../../../common/ownership';
import type { OwnershipClient } from '../../ownership/ownership_client';

export const OWNERSHIP_DECIDE_TOOL_ID = 'platform.nightshift.ownership.decide';

const same = (a: string, b: string) => a.trim().toLowerCase() === b.trim().toLowerCase();

const ownershipDecideSchema = lazySchema(() =>
  z.object({
    entity: z.enum(['team', 'service']),
    name: z.string().min(1).max(MAX_NAME_LENGTH).describe('The team or service, as recorded.'),
    field: z
      .string()
      .max(50)
      .describe(
        'The suggested field: slack_channel, email, pagerduty, fallback_team for a team; owner (the value is the team) for a service.'
      ),
    value: z.string().max(MAX_NAME_LENGTH).describe('The suggested value to decide on.'),
    decision: z.enum(['accept', 'dismiss']),
  })
);

/**
 * Accepts or dismisses one suggestion, through the same calls the Teams and Services pages make,
 * for when a person says so in the chat ("accept the Slack one"). The person is the decider: the
 * agent never calls this on its own.
 */
export const createOwnershipDecideTool = ({
  getOwnership,
}: {
  getOwnership: () => OwnershipClient | undefined;
}): BuiltinToolDefinition<typeof ownershipDecideSchema> => ({
  id: OWNERSHIP_DECIDE_TOOL_ID,
  type: ToolType.builtin,
  description:
    'Accept or dismiss ONE pending suggestion on a team or service, only when the person asks you to in this chat ("accept the Slack one", "dismiss that email"). Never call it on your own initiative or to clear a backlog. It names the suggestion by its field and value (as listed by ownership.lookup) and returns the record\'s new state. A service owner suggestion is field "owner" with the team as the value.',
  tags: ['ownership'],
  schema: ownershipDecideSchema,
  annotations: {
    title: 'Accept or dismiss a suggestion',
    readOnlyHint: false,
    destructiveHint: false,
    idempotentHint: true,
    openWorldHint: false,
  },
  excludeFromMcp: true,
  handler: async ({ entity, name, field, value, decision }, context) => {
    const ownership = getOwnership();
    if (!ownership) {
      return {
        results: [
          createErrorResult({ message: 'Teams and services are not available.', metadata: {} }),
        ],
      };
    }
    const { request } = context;
    try {
      if (entity === 'team') {
        const slug = teamSlug(name);
        const team = await ownership.getTeam(request, slug);
        const suggestion = (team.suggestions ?? []).find(
          (item) => item.field === field && same(item.value, value)
        );
        if (!suggestion) {
          return {
            results: [
              createErrorResult({
                message: `${name} has no pending suggestion of ${field} ${value}. Nothing changed.`,
                metadata: { entity, name, field },
              }),
            ],
          };
        }
        const done =
          decision === 'accept'
            ? await ownership.acceptTeam(request, slug, { suggestionId: suggestion.id })
            : await ownership.dismissTeam(request, slug, { suggestionId: suggestion.id });
        return {
          results: [
            {
              type: ToolResultType.other,
              data: { decision, entity, name: done.name, field, value, status: done.status },
            },
          ],
        };
      }
      // A service's owner is a link to a team, decided by the team; its other fields by suggestion.
      const service = await ownership.getService(request, name);
      const suggestion =
        field === 'owner'
          ? undefined
          : (service.suggestions ?? []).find(
              (item) => item.field === field && same(item.value, value)
            );
      if (field === 'owner') {
        const pending = [service.owner, ...(service.other_owners ?? [])].some(
          (owner) =>
            owner?.status === 'suggested' &&
            (owner.team === teamSlug(value) || same(owner.name, value) || same(owner.team, value))
        );
        if (!pending) {
          return {
            results: [
              createErrorResult({
                message: `${name} has no pending owner suggestion of ${value}. Nothing changed.`,
                metadata: { entity, name, field },
              }),
            ],
          };
        }
      } else if (!suggestion) {
        return {
          results: [
            createErrorResult({
              message: `${name} has no pending suggestion of ${field} ${value}. Nothing changed.`,
              metadata: { entity, name, field },
            }),
          ],
        };
      }
      const options =
        field === 'owner' ? { team: teamSlug(value) } : { suggestionId: suggestion!.id };
      const done =
        decision === 'accept'
          ? await ownership.acceptService(request, name, options)
          : await ownership.dismissService(request, name, options);
      return {
        results: [
          {
            type: ToolResultType.other,
            data: { decision, entity, name: done.name, field, value, owner: done.owner },
          },
        ],
      };
    } catch (error) {
      return {
        results: [
          createErrorResult({
            message: error instanceof Error ? error.message : 'Could not decide it.',
            metadata: { entity, name },
          }),
        ],
      };
    }
  },
});
