/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { z } from '@kbn/zod';
import { createRequestBodySchema } from '../create/schemas';
import { readResponseBodySchema } from '../read/schemas';

export const updateRequestBodySchema = createRequestBodySchema;

export const updateResponseBodySchema = z.lazy(() => readResponseBodySchema);
