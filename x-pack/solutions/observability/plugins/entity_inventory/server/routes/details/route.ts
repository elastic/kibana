/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { MAX_FIELD_PATH_LENGTH } from '@kbn/entity-store/common';
import { z, lazySchema } from '@kbn/zod/v4';
import { MAX_DETAILS_ENTITIES } from '../../../common';
import type { DetailsResponse } from '../../../common';
import { createEntityInventoryServerRoute } from '../create_server_route';
import { INTERIM_AUTHZ } from '../interim_authz';
import { dateRangeRefinement, instantParam, isFromEarlierThanTo } from '../utils/request_params';
import { typeNameSchema } from '../utils/type_name_schema';
import { createAbortSignal } from '../utils/create_abort_signal';

// Bounds on the size of a request, not design limits.
const MAX_IDENTITY_FIELDS = 8;
const MAX_IDENTITY_VALUE_LENGTH = 1024;

const identityFieldParam = lazySchema(() => z.string().min(1).max(MAX_FIELD_PATH_LENGTH));
const identityValueParam = lazySchema(() =>
  z.union([z.string().min(1).max(MAX_IDENTITY_VALUE_LENGTH), z.number(), z.boolean(), z.null()])
);

export const detailsRoute = createEntityInventoryServerRoute({
  endpoint: 'POST /internal/entity_inventory/entities/{type}/_details',
  params: lazySchema(() =>
    z.object({
      path: z.object({ type: typeNameSchema }),
      body: z
        .object({
          from: instantParam,
          to: instantParam,
          entities: z
            .array(
              z
                .record(identityFieldParam, identityValueParam)
                .refine((entity) => Object.keys(entity).length <= MAX_IDENTITY_FIELDS, {
                  message: `at most ${MAX_IDENTITY_FIELDS} identity fields are allowed per entity`,
                })
            )
            .min(1)
            .max(MAX_DETAILS_ENTITIES),
        })
        .strict()
        .refine(isFromEarlierThanTo, dateRangeRefinement),
    })
  ),
  options: {
    access: 'internal',
    summary: 'Get the metric series of entities of a type',
    description:
      'Returns a bucketed series per requested entity and metric over the window, each series taken from the first source plan that has a value for it.',
  },
  security: INTERIM_AUTHZ,
  handler: async ({ request, params, getInventoryService }): Promise<DetailsResponse> => {
    const { path, body } = params;
    const inventoryService = await getInventoryService(request);
    return inventoryService.details({
      type: path.type,
      window: { from: body.from, to: body.to },
      entities: body.entities,
      signal: createAbortSignal(request.events.aborted$),
    });
  },
});
