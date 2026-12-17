/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import path from 'path';
import {
  getSLOGlobalSettingsResponseSchema,
  putSLOGlobalSettingsParamsSchema,
  putSLOGlobalSettingsResponseSchema,
} from '@kbn/slo-schema';
import { toGlobalSettingsResponse, updateGlobalSettings } from '../services/global_settings';
import { createSloServerRoute } from './utils/create_slo_server_route';
import { assertPlatinumLicense } from './utils/assert_platinum_license';
import { assertSloGlobalAdmin } from './utils/assert_slo_global_admin';

const GLOBAL_ADMIN_DESCRIPTION =
  'Global SLO settings apply to all spaces. You must have `all` privileges for the **SLOs** feature in the **Observability** section of the Kibana feature privileges in all spaces.';

const AVAILABILITY = { stability: 'tech_preview', since: '9.7.0' } as const;

export const getSLOGlobalSettingsRoute = createSloServerRoute({
  endpoint: 'GET /api/observability/slo_settings/global 2023-10-31',
  options: {
    access: 'public',
    summary: 'Get the global SLO settings',
    description: `${GLOBAL_ADMIN_DESCRIPTION} The response holds the saved settings and the resolved settings, which the \`xpack.slo.sliRetention\` setting in \`kibana.yml\` can override.`,
    operationId: 'getSloGlobalSettingsOp',
    availability: AVAILABILITY,
    oasOperationObject: () => path.join(__dirname, 'examples/get_global_settings.yaml'),
  },
  security: {
    authz: {
      requiredPrivileges: ['slo_write'],
    },
  },
  responses: {
    200: { description: 'Successful request', body: () => getSLOGlobalSettingsResponseSchema },
  },
  handler: async ({ request, logger, plugins, config, getScopedClients }) => {
    await assertPlatinumLicense(plugins);
    await assertSloGlobalAdmin({ authz: plugins.security.setup.authz, request });
    const { globalSettingsRepository } = await getScopedClients({ request, logger });

    const { settings, internal } = await globalSettingsRepository.getWithInternal();
    return toGlobalSettingsResponse({ stored: settings, override: config.sliRetention, internal });
  },
});

export const updateSLOGlobalSettingsRoute = createSloServerRoute({
  endpoint: 'PUT /api/observability/slo_settings/global 2023-10-31',
  options: {
    access: 'public',
    summary: 'Update the global SLO settings',
    description: `${GLOBAL_ADMIN_DESCRIPTION} To update \`sliRetention\`, you must also have the \`delete_index\` index privilege on \`.slo-observability.sli-*\`, because the SLI retention deletes SLI data for SLOs in all spaces. Each settings block is optional and replaced as a whole; send at least one. When \`xpack.slo.sliRetention\` is set in \`kibana.yml\`, the request still saves the value, and the \`kibana.yml\` value stays effective until it is removed. A change of \`sliIndexRounding\` applies to SLI data from the next UTC day. If \`sliIndexRounding.schedule\` has a segment that starts in the future, the change applies from the start of that segment instead. The response shows the schedule as it was before the change, because Kibana updates the schedule after it saves the request. Send a GET request to see the updated schedule.`,
    operationId: 'updateSloGlobalSettingsOp',
    availability: AVAILABILITY,
    oasOperationObject: () => path.join(__dirname, 'examples/put_global_settings.yaml'),
  },
  security: {
    authz: {
      requiredPrivileges: ['slo_write'],
    },
  },
  params: putSLOGlobalSettingsParamsSchema,
  responses: {
    200: { description: 'Successful request', body: () => putSLOGlobalSettingsResponseSchema },
  },
  handler: async ({ request, logger, params, plugins, config, getScopedClients }) => {
    await assertPlatinumLicense(plugins);
    await assertSloGlobalAdmin({
      authz: plugins.security.setup.authz,
      request,
      requireSliIndexDeletion: params.body.sliRetention !== undefined,
    });
    const { globalSettingsRepository } = await getScopedClients({ request, logger });

    return updateGlobalSettings({
      repository: globalSettingsRepository,
      taskManager: await plugins.taskManager.start(),
      logger,
      override: config.sliRetention,
      settings: params.body,
    });
  },
});
