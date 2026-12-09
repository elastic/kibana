/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { schema } from '@kbn/config-schema';
import type { IRouter } from '@kbn/core/server';
import type { License } from '@kbn/license-api-guard-plugin/server';

import { DATA_SET_BY_ID_ROUTE_PATH } from '../../../common';
import { DataSetsClient } from '../../data_sets_client';
import { getRouteErrorMessage } from '../../get_route_error_message';

import { datasetSchema } from './dataset_schema';

export function registerCreateDataset(router: IRouter, license: License): void {
  router.put(
    {
      path: DATA_SET_BY_ID_ROUTE_PATH,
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
          id: schema.string({ maxLength: 256 }),
        }),
        query: schema.object({
          // Elasticsearch's PUT creates or replaces; this rejects an existing name instead.
          create: schema.boolean({ defaultValue: false }),
        }),
        body: datasetSchema,
      },
    },
    router.handleLegacyErrors(
      license.guardApiRoute(async (context, request, response) => {
        const { id } = request.params;
        const { create } = request.query;
        const { client } = (await context.core).elasticsearch;
        const dataSetsClient = new DataSetsClient(client.asCurrentUser);
        try {
          const mappings = request.body.mappings as unknown as
            | { properties?: Record<string, unknown> }
            | undefined;
          if (mappings && Object.keys(mappings.properties ?? {}).length === 0) {
            return response.badRequest({
              body: {
                message: 'mappings.properties must contain at least one field',
              },
            });
          }
          if (create && (await dataSetsClient.exists(id))) {
            return response.conflict({
              body: { message: `A dataset named [${id}] already exists.` },
            });
          }
          await dataSetsClient.put(id, request.body);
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
