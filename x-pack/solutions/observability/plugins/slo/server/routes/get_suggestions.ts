/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { SO_SLO_TYPE } from '../saved_objects';
import { getTagSuggestions } from '../services/get_tag_suggestions';
import { createSloServerRoute } from './utils/create_slo_server_route';
import { assertPlatinumLicense } from './utils/assert_platinum_license';

export const getSLOSuggestionsRoute = createSloServerRoute({
  endpoint: 'GET /internal/observability/slos/suggestions',
  options: { access: 'internal' },
  security: {
    authz: {
      requiredPrivileges: ['slo_read'],
    },
  },
  handler: async ({ request, logger, plugins, getScopedClients }) => {
    await assertPlatinumLicense(plugins);
    const { soClient } = await getScopedClients({
      request,
      logger,
    });

    return await getTagSuggestions(soClient, SO_SLO_TYPE, 10000);
  },
});
