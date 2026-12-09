/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { lazySchema, z } from '@kbn/zod';
import { discoverSessionInternalParamsSchema } from '../api/internal_schema';

const MAX_ID_LENGTH = 256;

export const changeParamsSchema = lazySchema(() =>
  discoverSessionInternalParamsSchema
    .extend({ changeId: z.string().min(1).max(MAX_ID_LENGTH) })
    .strict()
);
