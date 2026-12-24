/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { SecurityApiKey } from '@elastic/elasticsearch/lib/api/types';

import type { QueryApiKeyResult } from '@kbn/security-plugin-types-common';
import { boundedString, z } from '@kbn/zod/v4';

import { booleanFromStringSchema, parseJsonString, safeNumberSchema } from './validation_helpers';
import type { RouteDefinitionParams } from '..';
import { wrapIntoCustomErrorResponse } from '../../errors';
import { createLicensedRouteHandler } from '../licensed_route_handler';

interface QueryClause {
  [key: string]: any;
}

const transformAPIKeyNames = (keys: SecurityApiKey[]) => {
  return keys.map((key) => {
    if (!key.name) {
      key.name = key.id;
    }
    return key;
  });
};

// `search_after` needs an order identical across requests, which index order (`_doc`) is not.
const SORT_TIEBREAKER_FIELDS = ['name', 'creation'] as const;

export function defineQueryApiKeysAndAggregationsRoute({
  router,
  getAuthenticationService,
}: RouteDefinitionParams) {
  router.post(
    // SECURITY: We don't apply any authorization tags (e.g., access:security) to this route because all actions performed
    // on behalf of the user making the request and governed by the user's own cluster privileges.
    {
      path: '/internal/security/api_key/_query',
      security: {
        authz: {
          enabled: false,
          reason: `This route delegates authorization to the scoped ES cluster client of the internal authentication service, and to Core's ES client`,
        },
      },
      validate: {
        body: z.preprocess(
          parseJsonString,
          z
            .strictObject({
              query: z.preprocess(parseJsonString, z.looseObject({})).optional(),
              size: safeNumberSchema.optional(),
              sort: z
                .preprocess(
                  parseJsonString,
                  z.strictObject({
                    field: boundedString.warn({
                      maxLength: 256,
                      label: 'security.api_key.query.sort.field',
                    }),
                    direction: z.enum(['asc', 'desc']),
                  })
                )
                .optional(),
              filters: z
                .preprocess(
                  parseJsonString,
                  z.strictObject({
                    usernames: z
                      .preprocess(
                        parseJsonString,
                        z
                          .array(
                            boundedString.warn({
                              maxLength: 256,
                              label: 'security.api_key.query.filters.usernames',
                            })
                          )
                          .max(100)
                      )
                      .optional(),
                    type: z.enum(['rest', 'cross_cluster', 'managed']).optional(),
                    expired: booleanFromStringSchema.optional(),
                  })
                )
                .optional(),
              searchAfter: z
                .preprocess(
                  parseJsonString,
                  z
                    .array(
                      z
                        .union([
                          boundedString.warn({
                            maxLength: 1024,
                            label: 'security.api_key.query.searchAfter',
                          }),
                          safeNumberSchema,
                        ])
                        .nullable()
                    )
                    .max(10)
                )
                .optional(),
            })
            .default({})
        ),
      },
      options: {
        access: 'internal',
      },
    },
    createLicensedRouteHandler(async (context, request, response) => {
      try {
        const esClient = (await context.core).elasticsearch.client;
        const authenticationService = getAuthenticationService();

        const [{ cluster: clusterPrivileges }, areApiKeysEnabled, areCrossClusterApiKeysEnabled] =
          await Promise.all([
            esClient.asCurrentUser.security.hasPrivileges({
              cluster: ['manage_security', 'read_security', 'manage_api_key', 'manage_own_api_key'],
            }),
            authenticationService.apiKeys.areAPIKeysEnabled(),
            authenticationService.apiKeys.areCrossClusterAPIKeysEnabled(),
          ]);

        if (!areApiKeysEnabled) {
          return response.notFound({
            body: {
              message:
                "API keys are disabled in Elasticsearch. To use API keys enable 'xpack.security.authc.api_key.enabled' setting.",
            },
          });
        }

        const alertingPrefixFilter = { prefix: { name: { value: 'Alerting: ' } } };
        const managedMetadataFilter = { term: { 'metadata.managed': true } };

        const { query, size, sort, filters, searchAfter } = request.body;

        const queryPayload: {
          bool: { must: QueryClause[]; should: QueryClause[]; must_not: QueryClause[] };
        } = { bool: { must: [], should: [], must_not: [] } };

        if (query) {
          queryPayload.bool.must.push(query);
        }
        queryPayload.bool.must.push({ term: { invalidated: false } });

        if (filters) {
          const { usernames, type, expired } = filters;

          if (type === 'managed') {
            queryPayload.bool.must.push({
              bool: {
                should: [alertingPrefixFilter, managedMetadataFilter],
              },
            });
          } else if (type === 'rest' || type === 'cross_cluster') {
            queryPayload.bool.must.push({ term: { type } });
            queryPayload.bool.must_not.push(alertingPrefixFilter, managedMetadataFilter);
          }

          if (expired === false) {
            // Active API keys are those that have an expiration date in the future or no expiration date at all
            const activeKeysDsl = {
              bool: {
                must: [
                  {
                    bool: {
                      should: [
                        {
                          range: {
                            expiration: {
                              gt: 'now',
                            },
                          },
                        },
                        {
                          bool: {
                            must_not: {
                              exists: {
                                field: 'expiration',
                              },
                            },
                          },
                        },
                      ],
                      minimum_should_match: 1,
                    },
                  },
                ],
              },
            };
            queryPayload.bool.must.push(activeKeysDsl);
          } else if (expired === true) {
            queryPayload.bool.must.push({ range: { expiration: { lte: 'now' } } });
          }

          if (usernames && usernames.length > 0) {
            queryPayload.bool.must.push({ terms: { username: usernames } });
          }
        }

        const transformedSort = sort && [
          { [sort.field]: { order: sort.direction } },
          ...SORT_TIEBREAKER_FIELDS.filter((field) => field !== sort.field).map((field) => ({
            [field]: { order: 'asc' as const },
          })),
        ];
        let queryResult: Partial<QueryApiKeyResult>;
        try {
          const queryResponse = await esClient.asCurrentUser.security.queryApiKeys({
            query: queryPayload,
            sort: transformedSort,
            size,
            search_after: searchAfter,
          });

          // Extract the sort values from the last API key for cursor-based pagination
          // ES returns sort values in `_sort` field when sorting is used
          const lastApiKey = queryResponse.api_keys[queryResponse.api_keys.length - 1];
          const nextSearchAfter = lastApiKey?._sort;

          queryResult = {
            // @ts-expect-error Elasticsearch client types do not know about Cross-Cluster API keys yet.
            apiKeys: transformAPIKeyNames(queryResponse.api_keys),
            total: queryResponse.total,
            count: queryResponse.api_keys.length,
            searchAfter: nextSearchAfter,
          };
        } catch ({ name, message }) {
          queryResult = { queryError: { name, message } };
        }

        const aggregationResponse = await esClient.asCurrentUser.security.queryApiKeys({
          filter_path: [
            'total',
            'aggregations.usernames.buckets.key',
            'aggregations.types.buckets.key',
            'aggregations.invalidated.doc_count',
            'aggregations.expired.doc_count',
            'aggregations.managed.buckets.metadataBased.doc_count',
            'aggregations.managed.buckets.namePrefixBased.doc_count',
          ],
          size: 0,
          query: { match: { invalidated: false } },
          aggs: {
            usernames: {
              terms: {
                field: 'username',
              },
            },
            types: {
              terms: {
                field: 'type',
              },
            },
            expired: {
              filter: {
                range: { expiration: { lte: 'now' } },
              },
            },
            // We need this bucket to separately count API keys that were created by the Alerting plugin using only the plugin name
            // From v8.14.0, the Alerting plugin will create all keys with the `metadata.managed` field set to `true`
            managed: {
              filters: {
                filters: {
                  metadataBased: managedMetadataFilter,
                  namePrefixBased: alertingPrefixFilter,
                },
              },
            },
          },
        });

        return response.ok<QueryApiKeyResult>({
          // @ts-expect-error Elasticsearch client types do not know about Cross-Cluster API keys yet.
          body: {
            aggregationTotal: aggregationResponse.total,
            aggregations: aggregationResponse.aggregations,
            canManageCrossClusterApiKeys:
              clusterPrivileges.manage_security && areCrossClusterApiKeysEnabled,
            canManageApiKeys: clusterPrivileges.manage_api_key,
            canManageOwnApiKeys: clusterPrivileges.manage_own_api_key,
            ...queryResult,
          },
        });
      } catch (error) {
        return response.customError(wrapIntoCustomErrorResponse(error));
      }
    })
  );
}
