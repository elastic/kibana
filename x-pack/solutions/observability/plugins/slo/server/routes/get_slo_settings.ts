/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { createSloServerRoute } from './utils/create_slo_server_route';

export const getSloSettingsRoute = createSloServerRoute({
  endpoint: 'GET /internal/slo/settings',
  options: { access: 'internal' },
  security: {
    authz: {
      requiredPrivileges: ['slo_read'],
    },
  },
  handler: async ({ request, logger, getScopedClients }) => {
    const { settingsRepository } = await getScopedClients({
      request,
      logger,
    });

    return await settingsRepository.get();
  },
});
