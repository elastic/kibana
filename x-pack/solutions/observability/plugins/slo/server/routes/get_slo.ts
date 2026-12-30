/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import path from 'path';
import { getSLOParamsSchema, getSLOResponseSchema } from '@kbn/slo-schema';
import { createSloServerRoute } from './utils/create_slo_server_route';

export const getSLORoute = createSloServerRoute({
  endpoint: 'GET /api/observability/slos/{id} 2023-10-31',
  options: {
    access: 'public',
    summary: 'Get an SLO',
    description:
      'You must have the `read` privileges for the **SLOs** feature in the **Observability** section of the Kibana feature privileges.',
    operationId: 'getSloOp',
    oasOperationObject: () => path.join(__dirname, 'examples/get_slo.yaml'),
  },
  security: {
    authz: {
      requiredPrivileges: ['slo_read'],
    },
  },
  params: getSLOParamsSchema,
  responses: {
    200: { description: 'Successful request', body: () => getSLOResponseSchema },
  },
  handler: async ({ request, params, getSloClient }) => {
    const sloClient = await getSloClient(request);
    return await sloClient.getSlo(params.path.id, params.query);
  },
});
