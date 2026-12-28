/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import path from 'path';
import { manageSLOParamsSchema } from '@kbn/slo-schema';
import { ManageSLO } from '../services/manage_slo';
import { createSloServerRoute } from './utils/create_slo_server_route';

export const disableSLORoute = createSloServerRoute({
  endpoint: 'POST /api/observability/slos/{id}/disable 2023-10-31',
  options: {
    access: 'public',
    summary: 'Disable an SLO',
    description:
      'You must have the `write` privileges for the **SLOs** feature in the **Observability** section of the Kibana feature privileges.',
    operationId: 'disableSloOp',
    oasOperationObject: () => path.join(__dirname, 'examples/disable_slo.yaml'),
  },
  security: {
    authz: {
      requiredPrivileges: ['slo_write'],
    },
  },
  params: manageSLOParamsSchema,
  handler: async ({ response, request, params, logger, getScopedClients }) => {
    const { repository, transformManager, summaryTransformManager, username } =
      await getScopedClients({ request, logger });

    const manageSLO = new ManageSLO(
      repository,
      transformManager,
      summaryTransformManager,
      username!
    );
    await manageSLO.disable(params.path.id);

    return response.noContent();
  },
});
