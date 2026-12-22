/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { z } from '@kbn/zod';
import type { getCreateRequestBodySchema, getCreateResponseBodySchema } from './schemas';

export type MapCreateRequestBody = z.output<ReturnType<typeof getCreateRequestBodySchema>>;
export type MapCreateResponseBody = z.output<ReturnType<typeof getCreateResponseBodySchema>>;
