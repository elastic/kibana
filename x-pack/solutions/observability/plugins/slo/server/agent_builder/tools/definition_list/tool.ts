/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { ToolType } from '@kbn/agent-builder-common';
import type { BuiltinToolDefinition } from '@kbn/agent-builder-server';
import { lazySchema, z } from '@kbn/zod/v4';
import { runSloTool } from '../run_slo_tool';
import { createSloToolAvailability } from '../slo_tool_availability';
import { SLO_DEFINITION_LIST_TOOL_ID } from '../tool_ids';
import type { SloToolDeps } from '../types';

const sloDefinitionListSchema = lazySchema(() =>
  z.object({
    search: z.string().max(256).optional().describe('Only return the SLOs whose name matches.'),
    tags: z
      .array(
        z
          .string()
          .max(256)
          .regex(/^[^,]*$/, 'A tag cannot contain a comma.')
      )
      .max(20)
      .optional()
      .describe('Only return the SLOs with these tags.'),
    page: z.number().int().min(1).optional().describe('The page to return, starting at 1.'),
    perPage: z
      .number()
      .int()
      .min(1)
      .max(100)
      .optional()
      .describe('The number of SLOs per page, at most 100.'),
  })
);

export const createSloDefinitionListTool = ({
  getSloClient,
  getLicensing,
  authz,
  logger,
}: SloToolDeps): BuiltinToolDefinition<typeof sloDefinitionListSchema> => ({
  id: SLO_DEFINITION_LIST_TOOL_ID,
  type: ToolType.builtin,
  description: `List the SLO definitions of the current space, optionally filtered by name or tags.
Returns a summary of each SLO: id, name, indicator type, objective, time window, budgeting method, tags, group by and whether it is enabled.
Use the get tool with an id to read the full definition, including the indicator parameters.`,
  annotations: {
    title: 'List SLO definitions',
    readOnlyHint: true,
    destructiveHint: false,
    idempotentHint: true,
    openWorldHint: false,
  },
  schema: sloDefinitionListSchema,
  tags: ['observability', 'slo'],
  availability: createSloToolAvailability({ getLicensing, authz, logger, privilege: 'slo_read' }),
  handler: async ({ search, tags, page, perPage }, { request }) =>
    runSloTool({
      action: 'list SLO definitions',
      request,
      getSloClient,
      logger,
      run: async (sloClient) => {
        const response = await sloClient.findDefinitions({
          search,
          tags: tags?.join(','),
          page: page?.toString(),
          perPage: perPage?.toString(),
        });

        return {
          page: response.page,
          perPage: response.perPage,
          total: response.total,
          results: response.results.map((slo) => ({
            id: slo.id,
            name: slo.name,
            description: slo.description,
            indicatorType: slo.indicator.type,
            objective: slo.objective,
            timeWindow: slo.timeWindow,
            budgetingMethod: slo.budgetingMethod,
            tags: slo.tags,
            groupBy: slo.groupBy,
            enabled: slo.enabled,
          })),
        };
      },
    }),
});
