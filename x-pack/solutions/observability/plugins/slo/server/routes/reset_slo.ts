/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import path from 'path';
import { resetSLOParamsSchema, resetSLOResponseSchema } from '@kbn/slo-schema';
import { ResetSLO } from '../services/reset_slo';
import { createSloServerRoute } from './utils/create_slo_server_route';
import { assertPlatinumLicense } from './utils/assert_platinum_license';

export const resetSLORoute = createSloServerRoute({
  endpoint: 'POST /api/observability/slos/{id}/_reset 2023-10-31',
  options: {
    access: 'public',
    summary: 'Reset an SLO',
    description:
      'You must have the `write` privileges for the **SLOs** feature in the **Observability** section of the Kibana feature privileges.',
    operationId: 'resetSloOp',
    oasOperationObject: () => path.join(__dirname, 'examples/reset_slo.yaml'),
  },
  security: {
    authz: {
      requiredPrivileges: ['slo_write'],
    },
  },
  params: resetSLOParamsSchema,
  responses: {
    200: { description: 'Successful request', body: () => resetSLOResponseSchema },
  },
  handler: async ({
    params,
    logger,
    request,
    plugins,
    corePlugins,
    getScopedClients,
    resourceInstallState,
  }) => {
    await assertPlatinumLicense(plugins);
    await resourceInstallState.ensureInstalled();

    const {
      scopedClusterClient,
      spaceId,
      repository,
      transformManager,
      summaryTransformManager,
      telemetry,
      esqlRollupStateRepository,
      esqlRollupApiKeyService,
    } = await getScopedClients({ request, logger });

    const basePath = corePlugins.http.basePath;

    const resetSLO = new ResetSLO(
      scopedClusterClient,
      repository,
      transformManager,
      summaryTransformManager,
      logger,
      spaceId,
      basePath,
      telemetry,
      esqlRollupStateRepository,
      esqlRollupApiKeyService
    );

    return await resetSLO.execute(params.path.id);
  },
});
