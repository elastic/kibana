/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */
import { z, lazySchema } from '@kbn/zod/v4';
import { defineRoute } from '../types';
import type { ApmSourceMapArtifactBody } from './source_map_types';

export interface ListSourceMapArtifactsResponse {
  artifacts: Array<{
    body: ApmSourceMapArtifactBody;
    id: string;
    created: string;
    compressionAlgorithm: 'none' | 'zlib';
    encryptionAlgorithm: 'none';
    decodedSha256: string;
    decodedSize: number;
    encodedSha256: string;
    encodedSize: number;
    identifier: string;
    packageName: string;
    relative_url: string;
    type?: string | undefined;
  }>;
  total: number;
}
// Keep in sync with the `perPage` maximum in the APM OpenAPI docs (api@apm@sourcemaps.yaml).
export const MAX_SOURCE_MAPS_PER_PAGE = 25;

export const listSourceMapsRoute = defineRoute<ListSourceMapArtifactsResponse | undefined>()({
  endpoint: 'GET /api/apm/sourcemaps 2023-10-31',
  params: lazySchema(() =>
    z.object({
      query: z
        .object({
          page: z.coerce.number().int().min(1).optional(),
          perPage: z.coerce.number().int().min(1).max(MAX_SOURCE_MAPS_PER_PAGE).optional(),
        })
        .optional(),
    })
  ),
});
