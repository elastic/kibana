/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { ApiKey } from '@kbn/security-plugin-types-common';
import { boundedString, z } from '@kbn/zod/v4';

import { booleanFromStringSchema, parseJsonString } from './validation_helpers';
import type { RouteDefinitionParams } from '..';
import { wrapError, wrapIntoCustomErrorResponse } from '../../errors';
import { createLicensedRouteHandler } from '../licensed_route_handler';

interface ResponseType {
  itemsInvalidated: Array<Pick<ApiKey, 'id' | 'name'>>;
  errors: Array<Pick<ApiKey, 'id' | 'name'> & { error: Error }>;
}

export function defineInvalidateApiKeysRoutes({ router }: RouteDefinitionParams) {
  router.post(
    {
      path: '/internal/security/api_key/invalidate',
      security: {
        authz: {
          enabled: false,
          reason: `This route delegates authorization to Core's ES client`,
        },
      },
      validate: {
        body: z.preprocess(
          parseJsonString,
          z.strictObject({
            apiKeys: z.preprocess(
              parseJsonString,
              z
                .array(
                  z.preprocess(
                    parseJsonString,
                    z.strictObject({
                      id: boundedString.warn({
                        maxLength: 256,
                        label: 'security.api_key.invalidate.apiKeys.id',
                      }),
                      name: boundedString.warn({
                        maxLength: 256,
                        label: 'security.api_key.invalidate.apiKeys.name',
                      }),
                    })
                  )
                )
                .max(1000)
            ),
            isAdmin: booleanFromStringSchema,
          })
        ),
      },
    },
    createLicensedRouteHandler(async (context, request, response) => {
      try {
        // Invalidate all API keys in parallel.
        const invalidationResult = (
          await Promise.all(
            request.body.apiKeys.map(async (key) => {
              try {
                const esClient = (await context.core).elasticsearch.client;
                const body: { ids: string[]; owner?: boolean } = { ids: [key.id] };
                if (!request.body.isAdmin) {
                  body.owner = true;
                }

                // Send the request to invalidate the API key and return an error if it could not be deleted.
                await esClient.asCurrentUser.security.invalidateApiKey(body);
                return { key, error: undefined };
              } catch (error) {
                return { key, error: wrapError(error) };
              }
            })
          )
        ).reduce(
          (responseBody, { key, error }) => {
            if (error) {
              responseBody.errors.push({ ...key, error });
            } else {
              responseBody.itemsInvalidated.push(key);
            }
            return responseBody;
          },
          { itemsInvalidated: [], errors: [] } as ResponseType
        );

        return response.ok({ body: invalidationResult });
      } catch (error) {
        return response.customError(wrapIntoCustomErrorResponse(error));
      }
    })
  );
}
