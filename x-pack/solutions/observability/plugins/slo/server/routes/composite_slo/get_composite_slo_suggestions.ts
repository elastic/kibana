/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { SO_SLO_COMPOSITE_TYPE } from '../../saved_objects';
import { getTagSuggestions } from '../../services/get_tag_suggestions';
import { createCompositeSloServerRoute } from './create_composite_slo_server_route';

export const getCompositeSLOSuggestionsRoute = createCompositeSloServerRoute({
  endpoint: 'GET /internal/observability/slo_composites/suggestions',
  options: { access: 'internal' },
  security: {
    authz: {
      requiredPrivileges: ['slo_read'],
    },
  },
  handler: async ({ request, logger, getScopedClients }) => {
    const { soClient } = await getScopedClients({ request, logger });

    return await getTagSuggestions(soClient, SO_SLO_COMPOSITE_TYPE, 1000);
  },
});
