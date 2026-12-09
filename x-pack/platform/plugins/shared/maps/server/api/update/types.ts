/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { z } from '@kbn/zod';
import type { updateRequestBodySchema, updateResponseBodySchema } from './schemas';

export type MapUpdateRequestBody = z.output<typeof updateRequestBodySchema>;
export type MapUpdateResponseBody = z.output<typeof updateResponseBodySchema>;
