/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { ToolType } from '@kbn/agent-builder-common';
import type { BuiltinToolDefinition } from '@kbn/agent-builder-server';
import { i18n } from '@kbn/i18n';
import { lazySchema, z } from '@kbn/zod/v4';
import { runSloTool } from '../run_slo_tool';
import { sloIdField } from '../slo_id_field';
import { createSloToolAvailability } from '../slo_tool_availability';
import { SLO_DELETE_TOOL_ID } from '../tool_ids';
import type { SloToolDeps } from '../types';

const sloDeleteSchema = lazySchema(() =>
  z.object({
    id: sloIdField('The SLO to delete.'),
  })
);

export const createSloDeleteTool = ({
  getSloClient,
  getLicensing,
  authz,
  logger,
}: SloToolDeps): BuiltinToolDefinition<typeof sloDeleteSchema> => ({
  id: SLO_DELETE_TOOL_ID,
  type: ToolType.builtin,
  description: `Delete an SLO of the current space. This cannot be undone. Only call this tool when the user explicitly asks to delete an SLO.
It removes the SLO definition, its transforms, its SLI and summary data, and its burn rate rules.
The user is asked to confirm before the SLO is deleted.`,
  annotations: {
    title: 'Delete SLO',
    readOnlyHint: false,
    destructiveHint: true,
    idempotentHint: false,
    openWorldHint: false,
  },
  schema: sloDeleteSchema,
  tags: ['observability', 'slo'],
  confirmation: {
    askUser: 'always',
    getConfirmation: async ({ toolParams: { id } }) => ({
      title: i18n.translate('xpack.slo.agentBuilder.tools.delete.confirmation.title', {
        defaultMessage: 'Delete SLO',
      }),
      message: i18n.translate('xpack.slo.agentBuilder.tools.delete.confirmation.message', {
        defaultMessage:
          'Delete the SLO "{id}"? Its transforms, SLI and summary data, and burn rate rules are removed too. This cannot be undone.',
        values: { id },
      }),
      confirm_text: i18n.translate('xpack.slo.agentBuilder.tools.delete.confirmation.confirm', {
        defaultMessage: 'Delete',
      }),
      cancel_text: i18n.translate('xpack.slo.agentBuilder.tools.delete.confirmation.cancel', {
        defaultMessage: 'Cancel',
      }),
    }),
  },
  availability: createSloToolAvailability({ getLicensing, authz, logger, privilege: 'slo_write' }),
  handler: async ({ id }, { request }) =>
    runSloTool({
      action: 'delete SLO',
      request,
      getSloClient,
      logger,
      run: async (sloClient) => {
        await sloClient.delete(id);
        return { deleted: true, id };
      },
    }),
});
