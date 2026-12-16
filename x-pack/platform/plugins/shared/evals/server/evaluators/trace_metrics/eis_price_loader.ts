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
 * How long the snapshot fallback is reused before the catalog is tried again, so a deployment
 * that cannot reach it does not wait on the fetch for every evaluation.
 */
export const SNAPSHOT_FALLBACK_TTL_MS = 60 * 60 * 1000;

export type EisPriceLoader = (log: Logger) => Promise<EisModelPrices>;

/**
 * Loads the EIS price table the way the `@kbn/evals` cost evaluator does, from the live catalog
 * with the bundled snapshot as fallback, but refreshes it, since a Kibana server outlives a suite
 * run. Concurrent evaluations share one fetch.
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
      .then((prices) => {
        if (prices.source === 'snapshot') {
          log.warn(
            `Could not read the EIS price catalog (${prices.error}); pricing with the ${prices.snapshotDate} snapshot`
          );
        }
        cached = {
          prices,
          expiresAt:
            now() +
            (prices.source === 'catalog' ? CATALOG_PRICES_TTL_MS : SNAPSHOT_FALLBACK_TTL_MS),
        };
        return prices;
      })
      .finally(() => {
        pending = undefined;
      });

    return pending;
  };
};
