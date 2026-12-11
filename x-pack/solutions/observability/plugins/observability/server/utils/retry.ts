/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { Logger } from '@kbn/logging';
import { retryTransientEsErrors as retryWithBackoff } from '@kbn/core-elasticsearch-server-utils';

/**
 * Retries any transient network or configuration issues encountered from Elasticsearch with an exponential backoff.
 * Should only be used to wrap operations that are idempotent and can be safely executed more than once.
 */
export const retryTransientEsErrors = <T>(
  esCall: () => Promise<T>,
  { logger }: { logger?: Logger } = {}
): Promise<T> =>
  retryWithBackoff(esCall, { logger, maxRetries: 5, initialDelayMs: 2_000, maxDelayMs: 64_000 });
