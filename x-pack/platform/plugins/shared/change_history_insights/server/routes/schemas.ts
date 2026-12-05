/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { boundedString, lazySchema, z } from '@kbn/zod';
import { MAX_INSIGHTS_LIMIT } from '../../common';

export const objectParamsSchema = lazySchema(() =>
  z
    .object({
      providerId: boundedString({ minLength: 1, maxLength: 256 }),
      objectId: boundedString({ minLength: 1, maxLength: 512 }),
    })
    .strict()
);

export const objectInsightsQuerySchema = lazySchema(() =>
  z
    .object({
      limit: z.coerce.number().int().min(1).max(MAX_INSIGHTS_LIMIT).optional(),
    })
    .strict()
);
