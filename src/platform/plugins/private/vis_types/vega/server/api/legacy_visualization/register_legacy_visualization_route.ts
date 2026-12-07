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
import { z, savedObjectId } from '@kbn/zod';
import {
  VEGA_LEGACY_VISUALIZATION_API_PATH,
  VEGA_LEGACY_VISUALIZATION_API_VERSION,
} from '../../../common/constants';
import {
  LEGACY_VEGA_PANEL_REPLACEMENT_DEFAULT,
  LEGACY_VEGA_PANEL_REPLACEMENT_FEATURE_FLAG,
} from '../../legacy_vega_panel_replacement/constants';
import { getLegacyVisualization } from './get_legacy_visualization';

const paramsSchema = z.object({
  id: savedObjectId().meta({ description: 'The legacy Vega visualization ID.' }),
});

/**
 * Registers the internal route that returns a legacy Vega visualization's content converted for a
 * `vega` panel. It is available only when `vega.legacyPanelReplacement` is on.
 */
export const registerLegacyVisualizationRoute = (
  router: VersionedRouter<RequestHandlerContext>,
  usageCounter: UsageCounter | undefined,
  logger: Logger
) => {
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
        validate: { request: { params: paramsSchema } },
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
            const body = await getLegacyVisualization({
              savedObjectsClient: core.savedObjects.client,
              id: req.params.id,
              logger,
            });
            return res.ok({ body });
          } catch (e) {
            if (e.isBoom && e.output.statusCode === 404) {
              return res.notFound({ body: { message: e.message } });
            }
            if (e.isBoom && e.output.statusCode === 400) {
              return res.badRequest({ body: { message: e.message } });
            }
            return writeErrorHandler(e, res, logger, req);
          }
        })
    );
};
