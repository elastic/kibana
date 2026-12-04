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
import { sloIdField } from '../slo_id_field';
import { createSloToolAvailability } from '../slo_tool_availability';
import { SLO_DEFINITION_GET_TOOL_ID } from '../tool_ids';
import type { SloToolDeps } from '../types';

const sloDefinitionGetSchema = lazySchema(() =>
  z.object({
    id: sloIdField('Use the list tool to find it.'),
  })
);

export const createSloDefinitionGetTool = ({
  getSloClient,
  getLicensing,
  authz,
  logger,
}: SloToolDeps): BuiltinToolDefinition<typeof sloDefinitionGetSchema> => ({
  id: SLO_DEFINITION_GET_TOOL_ID,
  type: ToolType.builtin,
  description: `Get the full definition of one SLO of the current space: indicator and its parameters, objective, time window, budgeting method, settings, group by, tags and revision.
An unknown id returns a not-found error.`,
  annotations: {
    title: 'Get SLO definition',
    readOnlyHint: true,
    destructiveHint: false,
    idempotentHint: true,
    openWorldHint: false,
  },
  schema: sloDefinitionGetSchema,
  tags: ['observability', 'slo'],
  availability: createSloToolAvailability({ getLicensing, authz, logger, privilege: 'slo_read' }),
  handler: async ({ id }, { request }) =>
    runSloTool({
      action: 'get SLO definition',
      request,
      getSloClient,
      logger,
      run: async (sloClient) => sloClient.getDefinition(id),
    }),
});
