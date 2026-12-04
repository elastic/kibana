/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { ToolType } from '@kbn/agent-builder-common';
import type { BuiltinToolDefinition } from '@kbn/agent-builder-server';
import { i18n } from '@kbn/i18n';
import { updateSLOParamsSchema } from '@kbn/slo-schema';
import { lazySchema, z } from '@kbn/zod/v4';
import { runSloTool } from '../run_slo_tool';
import { sloIdField } from '../slo_id_field';
import { createSloToolAvailability } from '../slo_tool_availability';
import { SLO_UPDATE_TOOL_ID } from '../tool_ids';
import type { SloToolDeps } from '../types';

const sloUpdateSchema = lazySchema(() =>
  z.object({
    id: sloIdField('The SLO to update.'),
    changes: updateSLOParamsSchema.shape.body
      .refine((changes) => Object.keys(changes).length > 0, {
        message: 'At least one field to change is required.',
      })
      .describe('Only the fields to change. A field that is left out keeps its current value.'),
  })
);

export const createSloUpdateTool = ({
  getSloClient,
  getLicensing,
  authz,
  logger,
}: SloToolDeps): BuiltinToolDefinition<typeof sloUpdateSchema> => ({
  id: SLO_UPDATE_TOOL_ID,
  type: ToolType.builtin,
  description: `Update an SLO of the current space. Only call this tool when the user explicitly asks to change an SLO.
Read the current definition with the get tool first, and send only the fields to change.
The user is asked to confirm before the SLO is updated. Changing the indicator, time window, budgeting method, objective or group by resets the SLO data.`,
  annotations: {
    title: 'Update SLO',
    readOnlyHint: false,
    destructiveHint: true,
    idempotentHint: false,
    openWorldHint: false,
  },
  schema: sloUpdateSchema,
  tags: ['observability', 'slo'],
  confirmation: {
    askUser: 'always',
    getConfirmation: async ({ toolParams: { id, changes } }) => ({
      title: i18n.translate('xpack.slo.agentBuilder.tools.update.confirmation.title', {
        defaultMessage: 'Update SLO',
      }),
      message: i18n.translate('xpack.slo.agentBuilder.tools.update.confirmation.message', {
        defaultMessage: 'Update the {fields} of the SLO "{id}"?',
        values: { id, fields: Object.keys(changes).join(', ') },
      }),
      confirm_text: i18n.translate('xpack.slo.agentBuilder.tools.update.confirmation.confirm', {
        defaultMessage: 'Update',
      }),
      cancel_text: i18n.translate('xpack.slo.agentBuilder.tools.update.confirmation.cancel', {
        defaultMessage: 'Cancel',
      }),
    }),
  },
  availability: createSloToolAvailability({ getLicensing, authz, logger, privilege: 'slo_write' }),
  handler: async ({ id, changes }, { request }) =>
    runSloTool({
      action: 'update SLO',
      request,
      getSloClient,
      logger,
      run: async (sloClient) => sloClient.update(id, changes),
    }),
});
