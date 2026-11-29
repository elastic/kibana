/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import type { Logger } from '@kbn/logging';
import { type Provider, OpenFeature } from '@openfeature/server-sdk';

const MAX_RETRIES = 5;
const INITIAL_RETRY_DELAY_MS = 1000;

const abortableDelay = (ms: number, signal?: AbortSignal): Promise<boolean> => {
  if (signal?.aborted) {
    return Promise.resolve(false);
  }
  return new Promise((resolve) => {
    const onAbort = () => {
      clearTimeout(timer);
      resolve(false);
    };
    const timer = setTimeout(() => {
      signal?.removeEventListener('abort', onAbort);
      resolve(true);
    }, ms);
    signal?.addEventListener('abort', onAbort, { once: true });
  });
};

/**
 * Handles the setting of the Feature Flags provider and any retries that may be required.
 * This method is intentionally synchronous (no async/await) to avoid holding Kibana's startup on the feature flags setup.
 * @param provider The OpenFeature provider to set up.
 * @param logger You know, for logging.
 * @param signal Optional abort signal that cancels pending retries on shutdown.
 */
export async function setProviderWithRetries(
  provider: Provider,
  logger: Logger,
  signal?: AbortSignal
): Promise<void> {
  const attempt = async (retriesLeft: number, delayMs: number): Promise<void> => {
    if (signal?.aborted) {
      return;
    }

    try {
      await OpenFeature.setProviderAndWait(provider);
      logger.info('Feature flags provider successfully set up.');
    } catch (error) {
      if (signal?.aborted) {
        return;
      }
      const message = error instanceof Error ? error.message : String(error);
      logger.warn(
        `Failed to set up the feature flags provider: ${message}. Retrying ${retriesLeft} times more...`,
        { error }
      );
      if (retriesLeft <= 0) {
        logger.error(`Failed to set up the feature flags provider: ${message}`, {
          error,
        });
        return;
      }
      const shouldContinue = await abortableDelay(delayMs, signal);
      if (!shouldContinue) {
        return;
      }
      await attempt(retriesLeft - 1, delayMs * 2);
    }
  };

  await attempt(MAX_RETRIES, INITIAL_RETRY_DELAY_MS);
}
