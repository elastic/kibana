/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import path from 'path';
import { createSLOParamsSchema, createSLOResponseSchema } from '@kbn/slo-schema';
import { CreateSLO } from '../services';
import { createSloServerRoute } from './utils/create_slo_server_route';

export const createSLORoute = createSloServerRoute({
  endpoint: 'POST /api/observability/slos 2023-10-31',
  options: {
    access: 'public',
    summary: 'Create an SLO',
    description:
      'You must have `all` privileges for the **SLOs** feature in the **Observability** section of the Kibana feature privileges.',
    operationId: 'createSloOp',
    oasOperationObject: () => path.join(__dirname, 'examples/create_slo.yaml'),
    requiresResources: true,
  },
  security: {
    authz: {
      requiredPrivileges: ['slo_write'],
    },
  },
  params: createSLOParamsSchema,
  responses: {
    200: { description: 'Successful request', body: () => createSLOResponseSchema },
  },
  handler: async ({ params, logger, request, getScopedClients }) => {
    const {
      scopedClusterClient,
      internalSoClient,
      spaceId,
      repository,
      transformManager,
      summaryTransformManager,
      telemetry,
      username,
      basePath,
    } = await getScopedClients({ request, logger });

    const createSLO = new CreateSLO(
      scopedClusterClient,
      repository,
      internalSoClient,
      transformManager,
      summaryTransformManager,
      logger,
      spaceId,
      basePath,
      username!,
      telemetry
    );

    return await createSLO.execute(params.body);
  },
});
