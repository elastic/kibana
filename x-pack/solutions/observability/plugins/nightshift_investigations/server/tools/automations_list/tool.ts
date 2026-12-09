/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { z, lazySchema } from '@kbn/zod/v4';
import type { KibanaRequest } from '@kbn/core/server';
import type { SavedObjectsClientContract } from '@kbn/core-saved-objects-api-server';
import { ToolType } from '@kbn/agent-builder-common';
import { ToolResultType } from '@kbn/agent-builder-common/tools/tool_result';
import type { BuiltinToolDefinition } from '@kbn/agent-builder-server';
import { createErrorResult } from '@kbn/agent-builder-server';
import { MAX_NAME_LENGTH, teamSlug } from '../../../common/ownership';
import type { OwnershipClient } from '../../ownership/ownership_client';
import { AUTOMATION_LIST_FIND_OPTIONS } from '../../routes/automations/list_automations';
import type {
  NightshiftAutomationAttributes,
  NightshiftTriggerRow,
} from '../../lib/automations/types';

// DEMO ONLY: lets the Nightshift assistant see a team's automations before it proposes new ones.
export const AUTOMATIONS_LIST_TOOL_ID = 'platform.nightshift.automations.list';

export const MAX_LISTED_AUTOMATIONS = 50;

const automationsListSchema = lazySchema(() =>
  z.object({
    team: z
      .string()
      .max(MAX_NAME_LENGTH)
      .optional()
      .describe('Team name or slug. Leave out to list automations of every team.'),
  })
);

/** One short line per trigger row, enough to tell automations apart. */
export const summarizeTrigger = ({ rows }: NightshiftAutomationAttributes['trigger']): string =>
  rows
    .map((row: NightshiftTriggerRow) => {
      if (row.kind === 'schedule') return `schedule: ${row.schedulePreset}`;
      if (row.kind === 'slack') {
        return `slack message${row.channels?.length ? ` in ${row.channels.join(', ')}` : ''}`;
      }
      const parts = [
        ...(row.ruleNames ?? []),
        ...(row.ruleNamePattern ? [`"${row.ruleNamePattern}"`] : []),
        ...(row.severities?.length ? [`severity ${row.severities.join('/')}`] : []),
        ...(row.alertSources?.length
          ? [`${row.alertSourceMode === 'exclude' ? 'not ' : ''}${row.alertSources.join('/')}`]
          : []),
      ];
      return `alert${parts.length ? `: ${parts.join(', ')}` : ''}`;
    })
    .join('; ')
    .slice(0, 300);

/** The slug of the known team the name or slug points at, else the slug of the text itself. */
export const resolveTeamSlug = async (
  ownership: OwnershipClient | undefined,
  request: KibanaRequest,
  wanted: string
): Promise<{ slug: string; known: boolean; knownNames: string[] }> => {
  const teams = ownership ? await ownership.listTeams(request) : [];
  const live = teams.filter((team) => team.status !== 'dismissed');
  const slug = teamSlug(wanted);
  const match = live.find(
    (team) => team.slug === slug || team.name.toLowerCase() === wanted.trim().toLowerCase()
  );
  return {
    slug: match?.slug ?? slug,
    known: Boolean(match),
    knownNames: live.slice(0, 10).map((team) => team.name),
  };
};

/**
 * Lists the automations of a team, from the same saved objects the list route reads. Read-only.
 */
export const createAutomationsListTool = ({
  getOwnership,
  getAutomationsSoClient,
  getSpaceId,
}: {
  getOwnership: () => OwnershipClient | undefined;
  getAutomationsSoClient: (request: KibanaRequest, spaceId: string) => SavedObjectsClientContract;
  getSpaceId: (request: KibanaRequest) => string;
}): BuiltinToolDefinition<typeof automationsListSchema> => ({
  id: AUTOMATIONS_LIST_TOOL_ID,
  type: ToolType.builtin,
  description:
    "List Nightshift automations, optionally only a team's: id, name, whether it is enabled, its teams and a short trigger summary. Call it before proposing automations so you do not duplicate one. Read-only.",
  tags: ['investigation', 'automations'],
  schema: automationsListSchema,
  annotations: {
    title: 'List automations',
    readOnlyHint: true,
    destructiveHint: false,
    idempotentHint: true,
    openWorldHint: false,
  },
  excludeFromMcp: true,
  handler: async ({ team }, { request }) => {
    try {
      const wanted = team?.trim()
        ? await resolveTeamSlug(getOwnership(), request, team)
        : undefined;
      const soClient = getAutomationsSoClient(request, getSpaceId(request));
      const result = await soClient.find<NightshiftAutomationAttributes>(
        AUTOMATION_LIST_FIND_OPTIONS
      );
      const matching = result.saved_objects.filter(
        ({ attributes }) => !wanted || (attributes.teams ?? []).includes(wanted.slug)
      );
      return {
        results: [
          {
            type: ToolResultType.other,
            data: {
              ...(wanted ? { team: wanted.slug } : {}),
              total: matching.length,
              automations: matching.slice(0, MAX_LISTED_AUTOMATIONS).map(({ id, attributes }) => ({
                id,
                name: attributes.name,
                enabled: attributes.isEnabled,
                teams: attributes.teams ?? [],
                trigger: summarizeTrigger(attributes.trigger),
              })),
              truncated: matching.length > MAX_LISTED_AUTOMATIONS,
            },
          },
        ],
      };
    } catch (error) {
      return {
        results: [
          createErrorResult({
            message: error instanceof Error ? error.message : 'Could not list automations.',
            metadata: {},
          }),
        ],
      };
    }
  },
});
