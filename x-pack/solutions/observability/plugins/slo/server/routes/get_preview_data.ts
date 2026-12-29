/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { getPreviewDataParamsSchema } from '@kbn/slo-schema';
import { GetPreviewData } from '../services/get_preview_data';
import { createSloServerRoute } from './utils/create_slo_server_route';

export const getPreviewData = createSloServerRoute({
  endpoint: 'POST /internal/observability/slos/_preview',
  options: { access: 'internal' },
  security: {
    authz: {
      requiredPrivileges: ['slo_read'],
    },
  },
  params: getPreviewDataParamsSchema,
  handler: async ({ request, logger, params, getScopedClients, config }) => {
    const { scopedClusterClient, getDataViewsService, spaceId, isCpsAvailable } =
      await getScopedClients({ request, logger });

    const service = new GetPreviewData(
      scopedClusterClient.asCurrentUser,
      spaceId,
      await getDataViewsService(),
      { isServerless: config.isServerless, isCpsAvailable }
    );
    return await service.execute(params.body);
  },
});
