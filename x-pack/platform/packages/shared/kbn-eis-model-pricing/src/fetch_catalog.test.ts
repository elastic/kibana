/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { CatalogFetch } from './fetch_catalog';
import { fetchEisPriceCatalog, getEisModelPrices } from './fetch_catalog';
import { EIS_MODEL_PRICES, PRICE_TABLE_VERSION } from './snapshot';

const catalog = [
  {
    id: 'global.inference-chat-input_openai-gpt-6-sol',
    product_type: 'inference',
    unit: '1M Token',
    unit_amount: 3,
    start: '2026-01-01T00:00:00Z',
    end: null,
  },
  {
    id: 'global.inference-chat-output_openai-gpt-6-sol',
    product_type: 'inference',
    unit: '1M Token',
    unit_amount: 14,
    start: '2026-01-01T00:00:00Z',
    end: null,
  },
];

const respondWith =
  (
    body: string,
    { ok = true, status = 200 }: { ok?: boolean; status?: number } = {}
  ): CatalogFetch =>
  async () => ({
    ok,
    status,
    headers: { get: () => null },
    text: async () => body,
  });

const now = new Date('2026-06-01T00:00:00Z');

describe('fetchEisPriceCatalog', () => {
  it('parses the live catalog', async () => {
    const prices = await fetchEisPriceCatalog({
      fetchFn: respondWith(JSON.stringify(catalog)),
      now,
    });
    expect(prices).toEqual({
      'openai-gpt-6-sol': { input: 3, cachedInput: null, cacheWrite: null, output: 14 },
    });
  });

  it('rejects responses that are not a usable catalog', async () => {
    await expect(
      fetchEisPriceCatalog({ fetchFn: respondWith('', { ok: false, status: 503 }), now })
    ).rejects.toThrow('status 503');
    await expect(
      fetchEisPriceCatalog({ fetchFn: respondWith(JSON.stringify(catalog)), maxBodyBytes: 10, now })
    ).rejects.toThrow('too large');
  });
});

describe('getEisModelPrices', () => {
  it('returns the live catalog when it can be read', async () => {
    const result = await getEisModelPrices({ fetchFn: respondWith(JSON.stringify(catalog)), now });
    expect(result).toMatchObject({ source: 'catalog', fetchedAt: now.toISOString() });
  });

  it('falls back to the bundled snapshot when the catalog cannot be read', async () => {
    const result = await getEisModelPrices({
      fetchFn: async () => {
        throw new Error('network down');
      },
      now,
    });
    expect(result).toEqual({
      source: 'snapshot',
      prices: EIS_MODEL_PRICES,
      version: PRICE_TABLE_VERSION,
      error: 'network down',
    });
  });
});
