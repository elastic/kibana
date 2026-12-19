/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import path from 'path';
import { updateSLOParamsSchema, updateSLOResponseSchema } from '@kbn/slo-schema';
import { UpdateSLO } from '../services';
import { createSloServerRoute } from './utils/create_slo_server_route';

export const updateSLORoute = createSloServerRoute({
  endpoint: 'PUT /api/observability/slos/{id} 2023-10-31',
  options: {
    access: 'public',
    summary: 'Update an SLO',
    description:
      'You must have the `write` privileges for the **SLOs** feature in the **Observability** section of the Kibana feature privileges.',
    operationId: 'updateSloOp',
    oasOperationObject: () => path.join(__dirname, 'examples/update_slo.yaml'),
    requiresResources: true,
  },
  security: {
    authz: {
      requiredPrivileges: ['slo_write'],
    },
  },
  params: updateSLOParamsSchema,
  responses: {
    200: { description: 'Successful request', body: () => updateSLOResponseSchema },
  },
  handler: async ({ params, logger, request, getScopedClients }) => {
    const {
      scopedClusterClient,
      spaceId,
      repository,
      transformManager,
      summaryTransformManager,
      telemetry,
      username,
      basePath,
    } = await getScopedClients({ request, logger });

    const updateSLO = new UpdateSLO(
      repository,
      transformManager,
      summaryTransformManager,
      scopedClusterClient,
      logger,
      spaceId,
      basePath,
      username!,
      telemetry
    );

    return await updateSLO.execute(params.path.id, params.body);
  },
});
