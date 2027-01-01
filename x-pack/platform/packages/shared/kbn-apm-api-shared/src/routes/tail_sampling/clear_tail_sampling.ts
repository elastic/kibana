/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */
import { z, lazySchema, savedObjectVersion } from '@kbn/zod/v4';
import { defineRoute } from '../types';
import type { TailSamplingResponse } from './types';

/**
 * Turns sampling off and clears the saved policies, so the next read returns `saved: false`.
 * Used when the last policy is deleted, because an enabled config needs at least one policy.
 *
 * The stored document is kept as an empty, disabled config rather than removed, so sampling
 * stays recorded as off. The response carries its `version`, which the next save sends back.
 *
 * `version` is the stored document's version from the last read. When it is set and the
 * document has changed since, the call fails with 409 and changes nothing.
 *
 * If the control API cannot turn sampling off, the config is kept (disabled, with
 * `policyState: 'failed'`) and returned, so nothing is left running without a record of it.
 */
export const clearTailSamplingRoute = defineRoute<TailSamplingResponse>()({
  endpoint: 'DELETE /internal/tail_sampling',
  params: lazySchema(() =>
    z.object({
      query: z.object({
        // Rejects an empty string: Saved Objects treats it as no version and skips the check.
        version: savedObjectVersion().optional(),
      }),
    })
  ),
});
