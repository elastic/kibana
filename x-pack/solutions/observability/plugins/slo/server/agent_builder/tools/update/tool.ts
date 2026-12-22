/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { ToolType } from '@kbn/agent-builder-common';
import { observabilitySloTools } from '@kbn/agent-builder-common/tools';
import type { BuiltinToolDefinition } from '@kbn/agent-builder-server';
import { i18n } from '@kbn/i18n';
import { sloIdSchema, updateSLOParamsSchema } from '@kbn/slo-schema';
import { lazySchema, z } from '@kbn/zod/v4';
import { runSloTool } from '../run_slo_tool';
import { escapeMarkdown, getSloConfirmationLabel } from '../confirmation_text';
import { createSloToolAvailability } from '../slo_tool_availability';
import type { SloToolDeps } from '../types';
import { sloUpdateWireSchema } from '../wire_schema';

// Changing these fields bumps the SLO revision, which reinstalls its transforms (see UpdateSLO).
const DATA_RESET_FIELDS: ReadonlySet<string> = new Set([
  'indicator',
  'timeWindow',
  'budgetingMethod',
  'objective',
  'groupBy',
  'settings',
]);

const sloUpdateSchema = lazySchema(() =>
  z.object({
    id: sloIdSchema.describe('The SLO id. The SLO to update.'),
    changes: sloUpdateWireSchema
      .refine((changes) => Object.keys(changes).length > 0, {
        message: 'At least one field to change is required.',
      })
      .describe('Only the fields to change. A field that is left out keeps its current value.'),
  })
);

export const createSloUpdateTool = (
  deps: SloToolDeps
): BuiltinToolDefinition<typeof sloUpdateSchema> => ({
  id: observabilitySloTools.update,
  type: ToolType.builtin,
  description: `Update an SLO of the current space. Only call this tool when the user explicitly asks to change an SLO.
Read the current definition with the get tool first, and send only the fields to change.
Changing the indicator, time window, budgeting method, objective, group by or settings resets the SLO data.`,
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
    getConfirmation: async ({ toolParams: { id, changes }, context: { request } }) => {
      // Agent Builder builds the confirmation before it validates the tool params.
      const fields = Object.keys(changes ?? {});
      const message = i18n.translate('xpack.slo.agentBuilder.tools.update.confirmation.message', {
        defaultMessage: 'Update the {fields} of the SLO {slo}?',
        values: {
          slo: await getSloConfirmationLabel(deps, request, id),
          fields: escapeMarkdown(fields.join(', ')),
        },
      });
      const resetsData = fields.some((field) => DATA_RESET_FIELDS.has(field));

      return {
        title: i18n.translate('xpack.slo.agentBuilder.tools.update.confirmation.title', {
          defaultMessage: 'Update SLO',
        }),
        message: resetsData
          ? `${message} ${i18n.translate(
              'xpack.slo.agentBuilder.tools.update.confirmation.dataReset',
              {
                defaultMessage:
                  'This change resets the SLO: its SLI and summary data are deleted and recomputed from the source data.',
              }
            )}`
          : message,
        confirm_text: i18n.translate('xpack.slo.agentBuilder.tools.update.confirmation.confirm', {
          defaultMessage: 'Update',
        }),
        cancel_text: i18n.translate('xpack.slo.agentBuilder.tools.update.confirmation.cancel', {
          defaultMessage: 'Cancel',
        }),
      };
    },
  },
  availability: createSloToolAvailability(deps, 'slo_write'),
  handler: async ({ id, changes }, { request }) =>
    runSloTool(deps, {
      action: 'update SLO',
      request,
      run: async (sloClient) =>
        sloClient.update(id, updateSLOParamsSchema.shape.body.parse(changes)),
    }),
});
