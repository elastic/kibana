/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { telemetryHandler } from '@kbn/as-code-shared-telemetry';
import { writeErrorHandler } from '@kbn/as-code-utils';
import type { VersionedRouter } from '@kbn/core-http-server';
import type { Logger, RequestHandlerContext } from '@kbn/core/server';
import type { UsageCounter } from '@kbn/usage-collection-plugin/server';
import {
  LEGACY_VEGA_PANEL_REPLACEMENT_DEFAULT,
  LEGACY_VEGA_PANEL_REPLACEMENT_FEATURE_FLAG,
  VEGA_LEGACY_VISUALIZATION_API_PATH,
  VEGA_LEGACY_VISUALIZATION_API_VERSION,
} from '../../../common/constants';
import {
  legacyVisualizationParamsSchema,
  updateLegacyVisualizationRequestBodySchema,
} from './schemas';
import { updateLegacyVisualization } from './update_legacy_visualization';

/**
 * Registers the internal route that saves a Vega editor's content to a legacy Vega visualization.
 * It is available only when `vega.legacyPanelReplacement` is on.
 */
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
        telemetryHandler(req, { usageCounter }, async () => {
          const { core } = await ctx.resolve(['core']);
          const enabled = await core.featureFlags.getBooleanValue(
            LEGACY_VEGA_PANEL_REPLACEMENT_FEATURE_FLAG,
            LEGACY_VEGA_PANEL_REPLACEMENT_DEFAULT
          );
          if (!enabled) return res.notFound();

          try {
            await updateLegacyVisualization({
              savedObjectsClient: core.savedObjects.client,
              id: req.params.id,
              body: req.body,
              logger,
            });
            // The saved content, which the legacy Vega visualization now reads back as.
            return res.ok({ body: req.body });
          } catch (e) {
            if (e.isBoom) {
              return res.customError({
                statusCode: e.output.statusCode,
                body: { message: e.message },
              });
            }
            return writeErrorHandler(e, res, logger, req);
          }
        })
    );
};
