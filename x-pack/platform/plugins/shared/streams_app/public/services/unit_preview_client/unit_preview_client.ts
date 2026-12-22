/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { StreamsRepositoryClient } from '@kbn/streams-plugin/public/api';
import type { UnitPreviewClient } from './types';

const UNIT_SAMPLE_ENDPOINT = 'POST /internal/streams/unit/{id}/_sample' as const;
const UNIT_SIMULATE_ENDPOINT = 'POST /internal/streams/unit/{id}/_simulate' as const;

/** The preview client of one unit. It sends each request as given: no `limit`, so `sample` returns its default of 100. */
export const createUnitPreviewClient = ({
  streamsRepositoryClient,
  unitId,
}: {
  streamsRepositoryClient: StreamsRepositoryClient;
  unitId: string;
}): UnitPreviewClient => ({
  sample: (request, { signal }) =>
    streamsRepositoryClient.fetch(UNIT_SAMPLE_ENDPOINT, {
      params: { path: { id: unitId }, body: request },
      signal,
    }),
  simulate: (request, { signal }) =>
    streamsRepositoryClient.fetch(UNIT_SIMULATE_ENDPOINT, {
      params: { path: { id: unitId }, body: request },
      signal,
    }),
});
