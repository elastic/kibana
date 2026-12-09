/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { z } from '@kbn/zod';
import type { asCodeSearchRequestSchema } from '@kbn/as-code-shared-schemas';
import type { searchResponseBodySchema } from './schemas';

// all search request params are optional
export type MapSearchRequestParams = Partial<z.output<typeof asCodeSearchRequestSchema>>;
export type MapSearchResponseBody = z.output<typeof searchResponseBodySchema>;
