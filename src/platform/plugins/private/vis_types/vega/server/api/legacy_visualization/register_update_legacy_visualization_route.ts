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
import { handleLegacyVisualizationRequest } from './handle_legacy_visualization_request';
import {
  legacyVisualizationParamsSchema,
  updateLegacyVisualizationRequestBodySchema,
} from './schemas';
import { updateLegacyVisualization } from './update_legacy_visualization';

/** Registers the internal route that saves a Vega editor's content to a legacy Vega visualization, while `vega.legacyPanelReplacement` is on. */
export const registerUpdateLegacyVisualizationRoute = (
  router: VersionedRouter<RequestHandlerContext>,
  usageCounter: UsageCounter | undefined,
  logger: Logger
): void => {
  router
    .put({
      path: `${VEGA_LEGACY_VISUALIZATION_API_PATH}/{id}`,
      access: 'internal',
      summary: 'Update a legacy Vega visualization from Vega panel content',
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
        validate: {
          request: {
            params: legacyVisualizationParamsSchema,
            body: updateLegacyVisualizationRequestBodySchema,
          },
        },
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
              body: await updateLegacyVisualization({
                savedObjectsClient,
                id: req.params.id,
                body: req.body,
                logger,
              }),
            }),
        })
    );
};
