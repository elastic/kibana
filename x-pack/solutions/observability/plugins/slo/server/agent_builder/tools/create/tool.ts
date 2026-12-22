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
import { createSLOParamsSchema } from '@kbn/slo-schema';
import { runSloTool } from '../run_slo_tool';
import { escapeMarkdown } from '../confirmation_text';
import { createSloToolAvailability } from '../slo_tool_availability';
import type { SloToolDeps } from '../types';
import { sloCreateWireSchema } from '../wire_schema';

export const createSloCreateTool = (
  deps: SloToolDeps
): BuiltinToolDefinition<typeof sloCreateWireSchema> => ({
  id: observabilitySloTools.create,
  type: ToolType.builtin,
  description: `Create an SLO in the current space. Only call this tool when the user explicitly asks to create an SLO, never to explore or test a definition.
Creating an SLO starts transforms that compute its SLI and summary data.
If the creation fails, the error message says which field is invalid: fix that field and try again once; if it still fails, report the error to the user.`,
  annotations: {
    title: 'Create SLO',
    readOnlyHint: false,
    destructiveHint: false,
    idempotentHint: false,
    openWorldHint: false,
  },
  schema: sloCreateWireSchema,
  tags: ['observability', 'slo'],
  confirmation: {
    askUser: 'always',
    getConfirmation: async ({ toolParams: { name, indicator } }) => ({
      title: i18n.translate('xpack.slo.agentBuilder.tools.create.confirmation.title', {
        defaultMessage: 'Create SLO',
      }),
      message: i18n.translate('xpack.slo.agentBuilder.tools.create.confirmation.message', {
        defaultMessage: 'Create the SLO "{name}" with a {indicatorType} indicator?',
        // Agent Builder builds the confirmation before it validates the tool params.
        values: { name: escapeMarkdown(name), indicatorType: escapeMarkdown(indicator?.type) },
      }),
      confirm_text: i18n.translate('xpack.slo.agentBuilder.tools.create.confirmation.confirm', {
        defaultMessage: 'Create',
      }),
      cancel_text: i18n.translate('xpack.slo.agentBuilder.tools.create.confirmation.cancel', {
        defaultMessage: 'Cancel',
      }),
    }),
  },
  availability: createSloToolAvailability(deps, 'slo_write'),
  handler: async (params, { request }) =>
    runSloTool(deps, {
      action: 'create SLO',
      request,
      run: async (sloClient) => sloClient.create(createSLOParamsSchema.shape.body.parse(params)),
    }),
});
