/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import path from 'path';
import { createSLOParamsSchema, createSLOResponseSchema } from '@kbn/slo-schema';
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
  handler: async ({ params, request, getSloClient }) => {
    const sloClient = await getSloClient(request);
    return await sloClient.create(params.body);
  },
});
