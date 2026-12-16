/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { MAX_FIELD_PATH_LENGTH } from '@kbn/entity-store/common';
import { z, lazySchema } from '@kbn/zod/v4';
import { MAX_FILTER_VALUE_LENGTH, MAX_FILTER_VALUES } from '../../../common';
import type { AttributeValuesResponse } from '../../../common';
import { createEntityInventoryServerRoute } from '../create_server_route';
import { INTERIM_AUTHZ } from '../interim_authz';
import {
  dateRangeRefinement,
  instantParam,
  isFromEarlierThanTo,
  listLimitParam,
} from '../utils/request_params';
import { typeNameSchema } from '../utils/type_name_schema';
import { createAbortSignal } from '../utils/create_abort_signal';
import { toDocumentFilterDsl } from '../utils/document_filter_dsl';

// Bounds on the size of a request, not design limits.
const MAX_TYPES = 32;
const MAX_FILTERS = 16;
const MAX_QUERY_LENGTH = 2048;

const textParam = lazySchema(() => z.string().min(1).max(MAX_FILTER_VALUE_LENGTH));
// An attribute is a column name: an identity field or attribute, as long as a field path.
const attributeParam = lazySchema(() => z.string().min(1).max(MAX_FIELD_PATH_LENGTH));

export const filterValuesRoute = createEntityInventoryServerRoute({
  endpoint: 'POST /internal/entity_inventory/filters/_values',
  params: lazySchema(() =>
    z.object({
      body: z
        .object({
          attribute: attributeParam,
          types: z.array(typeNameSchema).min(1).max(MAX_TYPES),
          filters: z
            .record(attributeParam, z.array(textParam).max(MAX_FILTER_VALUES))
            .refine((filters) => Object.keys(filters).length <= MAX_FILTERS, {
              message: `at most ${MAX_FILTERS} filters are allowed`,
            })
            .default({}),
          selected: z.array(textParam).max(MAX_FILTER_VALUES).default([]),
          from: instantParam,
          to: instantParam,
          limit: listLimitParam,
          search: z.string().trim().max(MAX_FILTER_VALUE_LENGTH).optional(),
          documentFilter: z
            .object({
              query: z
                .object({
                  language: z.enum(['kuery', 'lucene']),
                  query: z.string().max(MAX_QUERY_LENGTH),
                })
                .strict()
                .optional(),
            })
            .strict()
            .optional(),
        })
        .strict()
        .refine(isFromEarlierThanTo, dateRangeRefinement),
    })
  ),
  options: {
    access: 'internal',
    summary: 'List the values of a filter',
    description:
      'Returns the distinct values a dropdown can offer for an attribute that the types in scope suggest as a filter, narrowed by the other filters, with the selected values that are no longer offered. With a search text, only the values that contain it are returned, ignoring the case, and no selected value is reported as no longer offered. With a document filter, only the values of the documents that match its query are returned, and a selected value that no document matches is reported as no longer offered.',
  },
  security: INTERIM_AUTHZ,
  handler: async ({ request, params, getInventoryService }): Promise<AttributeValuesResponse> => {
    const { body } = params;
    const inventoryService = await getInventoryService(request);
    return inventoryService.listAttributeValues({
      attribute: body.attribute,
      types: body.types,
      selections: body.filters,
      selected: body.selected,
      window: { from: body.from, to: body.to },
      limit: body.limit,
      search: body.search,
      filter: body.documentFilter && toDocumentFilterDsl(body.documentFilter),
      signal: createAbortSignal(request.events.aborted$),
    });
  },
});
