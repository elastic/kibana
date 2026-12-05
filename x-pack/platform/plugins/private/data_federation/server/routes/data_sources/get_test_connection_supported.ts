/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { IRouter } from '@kbn/core/server';
import type { License } from '@kbn/license-api-guard-plugin/server';

import { DATA_SOURCE_TEST_SUPPORTED_ROUTE_PATH } from '../../../common';
import { DataSourcesClient } from '../../data_sources_client';

export function registerGetTestConnectionSupported(router: IRouter, license: License): void {
  router.get(
    {
      path: DATA_SOURCE_TEST_SUPPORTED_ROUTE_PATH,
      security: {
        authz: {
          enabled: false,
          reason:
            'This route only reports whether Elasticsearch exposes an API, which is the same for every user',
        },
      },
      options: {
        access: 'internal',
      },
      validate: false,
    },
    router.handleLegacyErrors(
      license.guardApiRoute(async (context, _request, response) => {
        const { client } = (await context.core).elasticsearch;
        // Serverless only lets operators call `_capabilities`, which end users are not.
        const dataSourcesClient = new DataSourcesClient(client.asInternalUser);
        const supported = await dataSourcesClient.isTestConnectionSupported();
        return response.ok({ body: { supported } });
      })
    )
  );
}
