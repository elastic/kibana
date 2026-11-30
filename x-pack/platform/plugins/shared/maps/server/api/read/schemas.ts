/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { z } from '@kbn/zod';
import {
  asCodeMetaSchema,
  getAsCodeTagsSchema,
  MAX_ID_LENGTH,
} from '@kbn/as-code-shared-schemas';
import { mapAttributesSchema } from '../../content_management/schema/v1/map_attributes_schema/map_attributes_schema';

export const readResponseBodySchema = z
  .object({
    id: z.string().max(MAX_ID_LENGTH).meta({
      description: 'The unique ID of the map.',
    }),
    data: mapAttributesSchema.extend({
      tags: getAsCodeTagsSchema().optional(),
    }),
    meta: asCodeMetaSchema,
  })
  .strict();
