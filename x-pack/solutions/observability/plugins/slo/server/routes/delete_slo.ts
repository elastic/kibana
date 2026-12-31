/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import path from 'path';
import { deleteSLOParamsSchema } from '@kbn/slo-schema';
import { createSloServerRoute } from './utils/create_slo_server_route';

export const deleteSLORoute = createSloServerRoute({
  endpoint: 'DELETE /api/observability/slos/{id} 2023-10-31',
  options: {
    access: 'public',
    summary: 'Delete an SLO',
    description:
      'You must have the `write` privileges for the **SLOs** feature in the **Observability** section of the Kibana feature privileges.',
    operationId: 'deleteSloOp',
    oasOperationObject: () => path.join(__dirname, 'examples/delete_slo.yaml'),
  },
  security: {
    authz: {
      requiredPrivileges: ['slo_write'],
    },
  },
  params: deleteSLOParamsSchema,
  handler: async ({ response, params, request, getSloClient }) => {
    const sloClient = await getSloClient(request);
    await sloClient.delete(params.path.id);
    return response.noContent();
  },
});
