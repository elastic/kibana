/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { z } from '@kbn/zod';
import fs from 'fs';
import path from 'path';
import type { CoreSetup, IRouter, Logger } from '@kbn/core/server';
import type { DataRequestHandlerContext } from '@kbn/data-plugin/server';
import { INDEX_SETTINGS_API_PATH, FONTS_API_PATH } from '../common/constants';
import { getIndexPatternSettings } from './lib/get_index_pattern_settings';
import { initMVTRoutes } from './mvt/mvt_routes';
import { initIndexingRoutes } from './data_indexing/indexing_routes';
import type { StartDeps } from './types';
import { registerReadRoute } from './api/read';
import { registerCreateRoute } from './api/create';
import { registerDeleteRoute } from './api/delete';
import { registerUpdateRoute } from './api/update';
import { registerSearchRoute } from './api/search';

export function initRoutes(coreSetup: CoreSetup<StartDeps>, logger: Logger) {
  const router: IRouter<DataRequestHandlerContext> = coreSetup.http.createRouter();

  registerReadRoute(coreSetup.http.createRouter(), logger);
  registerCreateRoute(coreSetup.http.createRouter(), logger);
  registerUpdateRoute(coreSetup.http.createRouter(), logger);
  registerDeleteRoute(coreSetup.http.createRouter(), logger);
  registerSearchRoute(coreSetup.http.createRouter(), logger);

  router.versioned
    .get({
      path: `${FONTS_API_PATH}/{fontstack}/{range}`,
      access: 'internal',
      security: {
        authz: {
          enabled: false,
          reason:
            'This route is opted out from authorization because it is only serving static files.',
        },
      },
    })
    .addVersion(
      {
        version: '1',
        validate: {
          request: {
            params: z
              .object({
                fontstack: z.string(),
                range: z.string(),
              })
              .strict(),
          },
        },
      },
      (context, request, response) => {
        const range = path.normalize(request.params.range);
        const rootPath = path.resolve(__dirname, 'fonts', 'open_sans');
        const fontPath = path.resolve(rootPath, `${range}.pbf`);
        return !fontPath.startsWith(rootPath)
          ? response.notFound()
          : new Promise((resolve) => {
              fs.readFile(fontPath, (error, data) => {
                if (error) {
                  resolve(response.notFound());
                } else {
                  resolve(
                    response.ok({
                      body: data,
                    })
                  );
                }
              });
            });
      }
    );

  router.versioned
    .get({
      path: INDEX_SETTINGS_API_PATH,
      access: 'internal',
      security: {
        authz: {
          enabled: false,
          reason:
            'This route is opted out from authorization because permissions will be checked by elasticsearch.',
        },
      },
    })
    .addVersion(
      {
        version: '1',
        validate: {
          request: {
            query: z
              .object({
                indexPatternTitle: z.string(),
              })
              .strict(),
          },
        },
      },
      async (context, request, response) => {
        const { query } = request;
        if (!query.indexPatternTitle) {
          logger.warn(`Required query parameter 'indexPatternTitle' not provided.`);
          return response.custom({
            body: `Required query parameter 'indexPatternTitle' not provided.`,
            statusCode: 400,
          });
        }

        try {
          const coreContext = await context.core;
          const resp = await coreContext.elasticsearch.client.asCurrentUser.indices.getSettings({
            index: query.indexPatternTitle,
          });
          const indexPatternSettings = getIndexPatternSettings(
            resp as unknown as Record<string, string | number | boolean>
          );
          return response.ok({
            body: indexPatternSettings,
          });
        } catch (error) {
          logger.warn(
            `Cannot load index settings for data view '${query.indexPatternTitle}', error: ${error.message}.`
          );
          return response.custom({
            body: 'Error loading index settings',
            statusCode: 400,
          });
        }
      }
    );

  initMVTRoutes({
    router,
    logger,
    getCore: async () => {
      const [core] = await coreSetup.getStartServices();
      return core;
    },
  });
  initIndexingRoutes({
    router,
    logger,
    getDataPlugin: async () => {
      const [, { data }] = await coreSetup.getStartServices();
      return data;
    },
  });
}
