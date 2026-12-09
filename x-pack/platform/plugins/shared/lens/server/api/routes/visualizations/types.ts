/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { z } from '@kbn/zod';

import type {
  lensCreateRequestBodySchema,
  lensCreateResponseBodySchema,
  lensGetResponseBodySchema,
  lensSearchResponseBodySchema,
  lensUpdateRequestBodySchema,
  lensUpdateResponseBodySchema,
} from './schema';
import type { lensResponseItemSchema } from './schema/common';

export type LensResponseItem = z.output<typeof lensResponseItemSchema>;

export type LensCreateRequestBody = z.output<typeof lensCreateRequestBodySchema>;
export type LensCreateResponseBody = z.output<typeof lensCreateResponseBodySchema>;
export type LensUpdateRequestBody = z.output<typeof lensUpdateRequestBodySchema>;
export type LensUpdateResponseBody = z.output<typeof lensUpdateResponseBodySchema>;
export type LensGetResponseBody = z.output<typeof lensGetResponseBodySchema>;
export type LensSearchResponseBody = z.output<typeof lensSearchResponseBodySchema>;
