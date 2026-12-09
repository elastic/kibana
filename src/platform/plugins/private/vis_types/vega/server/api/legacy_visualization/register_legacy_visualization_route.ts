/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import type { VersionedRouter } from '@kbn/core-http-server';
import type { Logger, RequestHandlerContext } from '@kbn/core/server';
import type { UsageCounter } from '@kbn/usage-collection-plugin/server';
import {
  VEGA_LEGACY_VISUALIZATION_API_PATH,
  VEGA_LEGACY_VISUALIZATION_API_VERSION,
} from '../../../common/constants';
import { getLegacyVisualization } from './get_legacy_visualization';
import { handleLegacyVisualizationRequest } from './handle_legacy_visualization_request';
import { legacyVisualizationParamsSchema } from './schemas';

/** Registers the internal route that returns a legacy Vega visualization's content converted for a `vega` panel, while `vega.legacyPanelReplacement` is on. */
export const registerLegacyVisualizationRoute = (
  router: VersionedRouter<RequestHandlerContext>,
  usageCounter: UsageCounter | undefined,
  logger: Logger
): void => {
  router
    .get({
      path: `${VEGA_LEGACY_VISUALIZATION_API_PATH}/{id}`,
      access: 'internal',
      summary: 'Get a legacy Vega visualization as Vega panel content',
      security: {
        authz: {
          enabled: false,
          reason: 'Relies on Saved Objects Client for authorization',
        },
      },
    })
    .addVersion(
      {
        version: VEGA_LEGACY_VISUALIZATION_API_VERSION,
        validate: { request: { params: legacyVisualizationParamsSchema } },
      },
      async (ctx, req, res) =>
        handleLegacyVisualizationRequest({
          ctx,
          req,
          res,
          usageCounter,
          logger,
          handler: async (savedObjectsClient) =>
            res.ok({
              body: await getLegacyVisualization({
                savedObjectsClient,
                id: req.params.id,
                logger,
              }),
            }),
        })
    );
};
