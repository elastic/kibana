/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { schema } from '@kbn/config-schema';
import type { IRouter } from '@kbn/core/server';
import type { License } from '@kbn/license-api-guard-plugin/server';

import { DATA_SOURCE_STATE_ROUTE_PATHS, type ResourceStateAction } from '../../../common';
import { DataSourcesClient } from '../../data_sources_client';
import { getRouteErrorMessage } from '../../get_route_error_message';
import { createSingleTargetNameValidator } from '../single_target_name';

const validateSingleDataSourceName = createSingleTargetNameValidator('data source');

/** Registers the route that opens (`open`) or closes (`close`) a data source. */
export function registerSetDataSourceState(
  router: IRouter,
  license: License,
  action: ResourceStateAction
): void {
  router.post(
    {
      path: DATA_SOURCE_STATE_ROUTE_PATHS[action],
      security: {
        authz: {
          enabled: false,
          reason: 'This route delegates authorization to the scoped ES client',
        },
      },
      options: {
        access: 'internal',
      },
      validate: {
        params: schema.object({
          id: schema.string({ maxLength: 256, validate: validateSingleDataSourceName }),
        }),
      },
    },
    router.handleLegacyErrors(
      license.guardApiRoute(async (context, request, response) => {
        const { id } = request.params;
        const { client } = (await context.core).elasticsearch;
        const dataSourcesClient = new DataSourcesClient(client.asCurrentUser);
        try {
          await dataSourcesClient.setState(id, action);
          return response.ok();
        } catch (error) {
          return response.badRequest({
            body: {
              message: getRouteErrorMessage(error),
            },
          });
        }
      })
    )
  );
}
