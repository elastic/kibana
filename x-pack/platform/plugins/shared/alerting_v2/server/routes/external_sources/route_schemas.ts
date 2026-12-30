/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { lazySchema, z } from '@kbn/zod/v4';
import { externalSourceIdSchema } from '@kbn/alerting-v2-schemas';

/** Path params schema for routes that accept a single external source ID. */
export const externalSourceIdParamsSchema = lazySchema(() =>
  z
    .object({
      id: externalSourceIdSchema.describe(
        'The ID of the external source. Copy it from the response when you create an external source, fetch one external source, or fetch the external source list.'
      ),
    })
    .strict()
);
