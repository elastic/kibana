/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { z, lazySchema } from '@kbn/zod';
import { getAsCodeTagsSchema } from '@kbn/as-code-shared-schemas';
import { mapAttributesSchema } from '../../content_management/schema/v1/map_attributes_schema/map_attributes_schema';
import { readResponseBodySchema } from '../read/schemas';

export const createRequestBodySchema = lazySchema(() =>
  mapAttributesSchema
    .extend({
      tags: getAsCodeTagsSchema().optional(),
    })
    .strict()
);

export const createResponseBodySchema = z.lazy(() => readResponseBodySchema);
