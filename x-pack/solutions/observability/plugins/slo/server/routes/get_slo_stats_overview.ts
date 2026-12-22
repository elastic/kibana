/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { getSLOStatsOverviewParamsSchema } from '@kbn/slo-schema';
import { GetSLOStatsOverview } from '../services/get_slo_stats_overview';
import { createSloServerRoute } from './utils/create_slo_server_route';

export const getSLOStatsOverview = createSloServerRoute({
  endpoint: 'GET /internal/observability/slos/overview',
  options: { access: 'internal' },
  security: {
    authz: {
      requiredPrivileges: ['slo_read'],
    },
  },
  params: getSLOStatsOverviewParamsSchema,
  handler: async ({ request, logger, params, getScopedClients }) => {
    const { scopedClusterClient, spaceId, settingsRepository, getRulesClient, getRacClient } =
      await getScopedClients({
        request,
        logger,
      });

    const [settings, rulesClient, racClient] = await Promise.all([
      settingsRepository.get(),
      getRulesClient(),
      getRacClient(),
    ]);

    const slosOverview = new GetSLOStatsOverview(
      scopedClusterClient,
      spaceId,
      logger,
      rulesClient,
      racClient,
      settings
    );

    return await slosOverview.execute(params?.query ?? {});
  },
});
