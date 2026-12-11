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
import { assertPlatinumLicense } from './utils/assert_platinum_license';

export const updateSLORoute = createSloServerRoute({
  endpoint: 'PUT /api/observability/slos/{id} 2023-10-31',
  options: {
    access: 'public',
    summary: 'Update an SLO',
    description:
      'You must have the `write` privileges for the **SLOs** feature in the **Observability** section of the Kibana feature privileges.',
    operationId: 'updateSloOp',
    oasOperationObject: () => path.join(__dirname, 'examples/update_slo.yaml'),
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
  handler: async ({
    context,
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

    const core = await context.core;
    const basePath = corePlugins.http.basePath;
    const userId = core.security.authc.getCurrentUser()?.username!;

    const updateSLO = new UpdateSLO(
      repository,
      transformManager,
      summaryTransformManager,
      scopedClusterClient,
      logger,
      spaceId,
      basePath,
      userId,
      telemetry,
      esqlRollupStateRepository,
      esqlRollupApiKeyService
    );

    return await updateSLO.execute(params.path.id, params.body);
  },
});
