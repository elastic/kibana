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

/**
 * Sets the Feature Flags provider and logs the outcome of its initialization.
 * This method is intentionally synchronous (no async/await) to avoid holding Kibana's startup on the feature flags setup.
 *
 * A failed initialization is not retried: OpenFeature ignores setting the same provider instance again.
 * Providers keep connecting in the background instead, and emit `PROVIDER_READY` once they recover.
 * @param provider The OpenFeature provider to set up.
 * @param logger You know, for logging.
 */
export function setProvider(provider: Provider, logger: Logger): Promise<void> {
  return OpenFeature.setProviderAndWait(provider).then(
    () => {
      logger.info('Feature flags provider successfully set up.');
    },
    (error) => {
      logger.error(
        `Failed to set up the feature flags provider: ${error.message}. Flags may evaluate to their default values until it recovers.`,
        { error }
      );
    }
  );
}
