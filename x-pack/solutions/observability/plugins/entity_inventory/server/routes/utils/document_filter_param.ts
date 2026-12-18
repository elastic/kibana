/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { estypes } from '@elastic/elasticsearch';
import { z, lazySchema } from '@kbn/zod/v4';

export const documentFilterParam = lazySchema(
  () =>
    z
      .record(z.string(), z.unknown())
      .refine((clause) => Object.keys(clause).length === 1, {
        message: 'a document filter must be one query clause',
      })
      .optional() as unknown as z.ZodOptional<z.ZodType<estypes.QueryDslQueryContainer>>
);
