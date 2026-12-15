/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { timeoutSignal } from '@kbn/std';
import { EIS_PRICE_CATALOG_URL, parseEisPriceCatalog, PriceCatalogError } from './catalog';
import { getPriceTableVersion } from './pricing';
import { EIS_MODEL_PRICES, PRICE_SNAPSHOT_DATE } from './snapshot';
import type { ModelPriceTable } from './types';

const DEFAULT_TIMEOUT_MS = 10_000;
/** The catalog is about 2 MB; anything far larger is not the catalog. */
const DEFAULT_MAX_BODY_BYTES = 10 * 1024 * 1024;

export type CatalogFetch = (
  url: string,
  init: { signal: AbortSignal }
) => Promise<{
  ok: boolean;
  status: number;
  headers: { get: (name: string) => string | null };
  body: ReadableStream<Uint8Array> | null;
}>;

const TOO_LARGE = 'The price catalog response is too large';

/** Reads the body chunk by chunk, counting bytes, and stops as soon as it exceeds the limit. */
const readBoundedBody = async (
  { headers, body }: Awaited<ReturnType<CatalogFetch>>,
  maxBodyBytes: number
): Promise<string> => {
  const contentLength = headers.get('content-length');
  if (contentLength !== null && !(Number(contentLength) <= maxBodyBytes)) {
    throw new PriceCatalogError(TOO_LARGE);
  }
  if (!body) {
    throw new PriceCatalogError('The price catalog response has no body');
  }

  const reader = body.getReader();
  const decoder = new TextDecoder();
  let text = '';
  let received = 0;
  try {
    for (let next = await reader.read(); !next.done; next = await reader.read()) {
      received += next.value.byteLength;
      if (received > maxBodyBytes) {
        await reader.cancel();
        throw new PriceCatalogError(TOO_LARGE);
      }
      text += decoder.decode(next.value, { stream: true });
    }
  } finally {
    reader.releaseLock();
  }
  return text + decoder.decode();
};

/** Releases an unread or partly read body, so a rejected response does not hold its connection. */
const cancelBody = async (body: ReadableStream<Uint8Array> | null): Promise<void> => {
  try {
    await body?.cancel();
  } catch {
    // The body is already closed or errored, so there is nothing left to release.
  }
};

export interface FetchEisModelPricesOptions {
  fetchFn?: CatalogFetch;
  url?: string;
  timeoutMs?: number;
  maxBodyBytes?: number;
  now?: Date;
  onWarning?: (message: string) => void;
}

/** A price table, where it came from, and its `getPriceTableVersion` fingerprint. */
export type EisModelPrices =
  | { source: 'catalog'; prices: ModelPriceTable; version: string; fetchedAt: string }
  | {
      source: 'snapshot';
      prices: ModelPriceTable;
      version: string;
      /** `PRICE_SNAPSHOT_DATE`, the date the snapshot was generated. */
      snapshotDate: string;
      error: string;
    };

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
  let response: Awaited<ReturnType<CatalogFetch>> | undefined;
  try {
    response = await fetchFn(url, { signal: deadline });
    if (!response.ok) {
      throw new PriceCatalogError(
        `The price catalog request failed with status ${response.status}`
      );
    }
    const body = await readBoundedBody(response, maxBodyBytes);
    return parseEisPriceCatalog(JSON.parse(body), { effectiveAt: now, onWarning });
  } catch (error) {
    await cancelBody(response?.body ?? null);
    throw error;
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
    const prices = await fetchEisPriceCatalog(options);
    return { source: 'catalog', prices, version: getPriceTableVersion(prices), fetchedAt };
  } catch (error) {
    return {
      source: 'snapshot',
      prices: EIS_MODEL_PRICES,
      version: getPriceTableVersion(EIS_MODEL_PRICES),
      snapshotDate: PRICE_SNAPSHOT_DATE,
      error: error instanceof Error ? error.message : String(error),
    };
  }
};
