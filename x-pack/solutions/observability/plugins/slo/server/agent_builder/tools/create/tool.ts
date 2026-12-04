/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { ToolType } from '@kbn/agent-builder-common';
import type { BuiltinToolDefinition } from '@kbn/agent-builder-server';
import { i18n } from '@kbn/i18n';
import { createSLOParamsSchema } from '@kbn/slo-schema';
import { lazySchema } from '@kbn/zod/v4';
import { runSloTool } from '../run_slo_tool';
import { createSloToolAvailability } from '../slo_tool_availability';
import { SLO_CREATE_TOOL_ID } from '../tool_ids';
import type { SloToolDeps } from '../types';

const sloCreateSchema = lazySchema(() => createSLOParamsSchema.shape.body);

export const createSloCreateTool = ({
  getSloClient,
  getLicensing,
  authz,
  logger,
}: SloToolDeps): BuiltinToolDefinition<typeof sloCreateSchema> => ({
  id: SLO_CREATE_TOOL_ID,
  type: ToolType.builtin,
  description: `Create an SLO in the current space. Only call this tool when the user explicitly asks to create an SLO, never to explore or test a definition.
The user is asked to confirm before the SLO is created. Creating an SLO starts transforms that compute its SLI and summary data.
If the creation fails, the error message says which field is invalid: fix that field and try again once; if it still fails, report the error to the user.`,
  annotations: {
    title: 'Create SLO',
    readOnlyHint: false,
    destructiveHint: false,
    idempotentHint: false,
    openWorldHint: false,
  },
  schema: sloCreateSchema,
  tags: ['observability', 'slo'],
  confirmation: {
    askUser: 'always',
    getConfirmation: async ({ toolParams: { name, indicator } }) => ({
      title: i18n.translate('xpack.slo.agentBuilder.tools.create.confirmation.title', {
        defaultMessage: 'Create SLO',
      }),
      message: i18n.translate('xpack.slo.agentBuilder.tools.create.confirmation.message', {
        defaultMessage: 'Create the SLO "{name}" with a {indicatorType} indicator?',
        values: { name, indicatorType: indicator.type },
      }),
      confirm_text: i18n.translate('xpack.slo.agentBuilder.tools.create.confirmation.confirm', {
        defaultMessage: 'Create',
      }),
      cancel_text: i18n.translate('xpack.slo.agentBuilder.tools.create.confirmation.cancel', {
        defaultMessage: 'Cancel',
      }),
    }),
  },
  availability: createSloToolAvailability({ getLicensing, authz, logger, privilege: 'slo_write' }),
  handler: async (params, { request }) =>
    runSloTool({
      action: 'create SLO',
      request,
      getSloClient,
      logger,
      run: async (sloClient) => sloClient.create(params),
    }),
});
