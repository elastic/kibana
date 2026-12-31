/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { getEisModelPrices, type EisModelPrices } from '@kbn/eis-model-pricing';
import type { Logger } from '@kbn/logging';

/** How long live catalog prices are reused before they are fetched again. */
export const CATALOG_PRICES_TTL_MS = 24 * 60 * 60 * 1000;
/**
 * How long to wait after a failed fetch before trying the catalog again, so a deployment that
 * cannot reach it does not wait on the fetch for every evaluation.
 */
export const FAILED_FETCH_RETRY_MS = 60 * 60 * 1000;

export type EisPriceLoader = (log: Logger) => Promise<EisModelPrices>;

/**
 * Loads the EIS price table the way the `@kbn/evals` cost evaluator does, from the live catalog
 * with the bundled snapshot as fallback, but refreshes it, since a Kibana server outlives a suite
 * run. A failed refresh keeps the last catalog rather than the older snapshot. Concurrent
 * evaluations share one fetch.
 */
export const createEisPriceLoader = ({
  fetchPrices = getEisModelPrices,
  now = Date.now,
}: {
  fetchPrices?: typeof getEisModelPrices;
  now?: () => number;
} = {}): EisPriceLoader => {
  let cached: { prices: EisModelPrices; expiresAt: number } | undefined;
  let pending: Promise<EisModelPrices> | undefined;

  return async (log) => {
    if (cached && now() < cached.expiresAt) {
      return cached.prices;
    }

    pending ??= fetchPrices({
      onWarning: (message) => log.warn(`EIS price catalog: ${message}`),
    })
      .then((fetched) => {
        // Any catalog fetched since this process started is newer than the bundled snapshot.
        const lastCatalog = cached?.prices.source === 'catalog' ? cached.prices : undefined;
        if (fetched.source === 'snapshot') {
          log.warn(
            `Could not read the EIS price catalog (${fetched.error}); pricing with ${
              lastCatalog
                ? `the catalog fetched at ${lastCatalog.fetchedAt}`
                : `the ${fetched.snapshotDate} snapshot`
            }`
          );
        }
        const prices = fetched.source === 'snapshot' && lastCatalog ? lastCatalog : fetched;
        cached = {
          prices,
          expiresAt:
            now() + (fetched.source === 'catalog' ? CATALOG_PRICES_TTL_MS : FAILED_FETCH_RETRY_MS),
        };
        return prices;
      })
      .finally(() => {
        pending = undefined;
      });

    return pending;
  };
};
