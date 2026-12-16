/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { z } from '@kbn/zod';
import { asCodeMetaSchema, getAsCodeTagsSchema } from '@kbn/as-code-shared-schemas';
import { MAX_SAVED_OBJECT_ID_LENGTH } from '@kbn/core-saved-objects-server';
import { getMapAttributesSchema } from '../schemas/map_attributes_schema/map_attributes_schema';

export const getReadResponseBodySchema = () =>
  z
    .object({
      // Existing saved object IDs can be longer than the as-code creation limit (MAX_ID_LENGTH, 250),
      // so bound the response by the Saved Objects limit to avoid rejecting valid maps.
      id: z.string().max(MAX_SAVED_OBJECT_ID_LENGTH).meta({
        description: 'The unique ID of the map.',
      }),
      data: getMapAttributesSchema().extend({
        tags: getAsCodeTagsSchema().optional(),
      }),
      meta: asCodeMetaSchema,
    })
    .strict();
