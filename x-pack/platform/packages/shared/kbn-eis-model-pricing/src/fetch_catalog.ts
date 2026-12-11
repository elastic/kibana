/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { timeoutSignal } from '@kbn/std';
import { EIS_PRICE_CATALOG_URL, parseEisPriceCatalog, PriceCatalogError } from './catalog';
import { EIS_MODEL_PRICES, PRICE_TABLE_VERSION } from './snapshot';
import type { ModelPriceTable } from './types';

const DEFAULT_TIMEOUT_MS = 10_000;
/** The catalog is about 1.5 MB; anything far larger is not the catalog. */
const DEFAULT_MAX_BODY_BYTES = 10 * 1024 * 1024;

export type CatalogFetch = (
  url: string,
  init: { signal: AbortSignal }
) => Promise<{
  ok: boolean;
  status: number;
  headers: { get: (name: string) => string | null };
  text: () => Promise<string>;
}>;

export interface FetchEisModelPricesOptions {
  fetchFn?: CatalogFetch;
  url?: string;
  timeoutMs?: number;
  maxBodyBytes?: number;
  now?: Date;
  onWarning?: (message: string) => void;
}

export type EisModelPrices =
  | { source: 'catalog'; prices: ModelPriceTable; fetchedAt: string }
  | { source: 'snapshot'; prices: ModelPriceTable; version: string; error: string };

/** Fetches and parses the live price catalog; throws when it is unreachable or unusable. */
export const fetchEisPriceCatalog = async ({
  fetchFn = fetch,
  url = EIS_PRICE_CATALOG_URL,
  timeoutMs = DEFAULT_TIMEOUT_MS,
  maxBodyBytes = DEFAULT_MAX_BODY_BYTES,
  now = new Date(),
  onWarning,
}: FetchEisModelPricesOptions = {}): Promise<ModelPriceTable> => {
  const deadline = timeoutSignal(timeoutMs);
  try {
    const response = await fetchFn(url, { signal: deadline });
    if (!response.ok) {
      throw new PriceCatalogError(
        `The price catalog request failed with status ${response.status}`
      );
    }
    const contentLength = Number(response.headers.get('content-length'));
    if (Number.isFinite(contentLength) && contentLength > maxBodyBytes) {
      throw new PriceCatalogError('The price catalog response is too large');
    }
    const body = await response.text();
    if (body.length > maxBodyBytes) {
      throw new PriceCatalogError('The price catalog response is too large');
    }
    return parseEisPriceCatalog(JSON.parse(body), { effectiveAt: now, onWarning });
  } finally {
    deadline.dispose();
  }
};

/**
 * Live catalog prices, falling back to the bundled snapshot when the catalog cannot be fetched
 * or parsed, so callers always get a price table and can tell which one they got.
 */
export const getEisModelPrices = async (
  options: FetchEisModelPricesOptions = {}
): Promise<EisModelPrices> => {
  const fetchedAt = (options.now ?? new Date()).toISOString();
  try {
    return { source: 'catalog', prices: await fetchEisPriceCatalog(options), fetchedAt };
  } catch (error) {
    return {
      source: 'snapshot',
      prices: EIS_MODEL_PRICES,
      version: PRICE_TABLE_VERSION,
      error: error instanceof Error ? error.message : String(error),
    };
  }
};
