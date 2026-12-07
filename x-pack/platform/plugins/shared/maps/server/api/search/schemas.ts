/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import {
  asCodeMetaSchema,
  asCodePaginationResponseMetaSchema,
  getAsCodeTagsSchema,
  MAX_DESCRIPTION_LENGTH,
  MAX_TITLE_LENGTH,
  PAGINATION_MAX_SIZE,
} from '@kbn/as-code-shared-schemas';
import { MAX_SAVED_OBJECT_ID_LENGTH } from '@kbn/core-saved-objects-server';
import { z } from '@kbn/zod';

export const searchResponseBodySchema = z
  .object({
    data: z
      .array(
        z
          .object({
            id: z.string().max(MAX_SAVED_OBJECT_ID_LENGTH).meta({
              description: 'The unique ID of the map.',
            }),
            data: z
              .object({
                description: z
                  .string()
                  .max(MAX_DESCRIPTION_LENGTH)
                  .optional()
                  .meta({ description: 'A short description of the map.' }),
                tags: getAsCodeTagsSchema().optional(),
                title: z.string().max(MAX_TITLE_LENGTH).meta({ description: 'The map title.' }),
              })
              .strict(),
            meta: asCodeMetaSchema,
          })
          .strict()
      )
      .min(0)
      .max(PAGINATION_MAX_SIZE)
      .meta({ description: 'List of maps matching the query.' }),
    meta: asCodePaginationResponseMetaSchema,
  })
  .strict();
