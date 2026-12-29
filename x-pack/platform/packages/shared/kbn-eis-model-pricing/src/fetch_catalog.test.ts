/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { CatalogFetch } from './fetch_catalog';
import { fetchEisPriceCatalog, getEisModelPrices } from './fetch_catalog';
import { getPriceTableVersion } from './pricing';
import { EIS_MODEL_PRICES, PRICE_SNAPSHOT_DATE } from './snapshot';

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
    {
      ok = true,
      status = 200,
      contentLength = null,
    }: { ok?: boolean; status?: number; contentLength?: string | null } = {}
  ): CatalogFetch =>
  async () => ({
    ok,
    status,
    headers: { get: (name) => (name === 'content-length' ? contentLength : null) },
    body: new Response(body).body,
  });

const now = new Date('2026-06-01T00:00:00Z');

describe('fetchEisPriceCatalog', () => {
  it('parses the live catalog', async () => {
    const prices = await fetchEisPriceCatalog({
      fetchFn: respondWith(JSON.stringify(catalog)),
      now,
    });
    expect(prices).toEqual({
      'openai-gpt-6-sol': {
        input: 3,
        cachedInput: null,
        cacheWrite: null,
        output: 14,
        effectiveFrom: '2026-01-01',
      },
    });
  });

  it('rejects responses that are not a usable catalog', async () => {
    await expect(
      fetchEisPriceCatalog({ fetchFn: respondWith('', { ok: false, status: 503 }), now })
    ).rejects.toThrow('status 503');
    await expect(
      fetchEisPriceCatalog({ fetchFn: respondWith(JSON.stringify(catalog)), maxBodyBytes: 10, now })
    ).rejects.toThrow('too large');
    await expect(
      fetchEisPriceCatalog({
        fetchFn: respondWith('[]', { contentLength: '999999' }),
        maxBodyBytes: 10,
        now,
      })
    ).rejects.toThrow('too large');
  });

  it('releases the response body when the catalog is rejected before it is read', async () => {
    const cancel = jest.fn(async () => {});
    const body = new ReadableStream<Uint8Array>({ cancel });
    await expect(
      fetchEisPriceCatalog({
        fetchFn: async () => ({ ok: false, status: 503, headers: { get: () => null }, body }),
        now,
      })
    ).rejects.toThrow('status 503');
    expect(cancel).toHaveBeenCalled();
  });

  it('counts the body limit in bytes rather than characters', async () => {
    // Three characters but four bytes past the catalog, as "é" is two bytes in UTF-8.
    const body = `${JSON.stringify(catalog)}  é`;
    await expect(
      fetchEisPriceCatalog({ fetchFn: respondWith(body), maxBodyBytes: body.length, now })
    ).rejects.toThrow('too large');
  });
});

describe('getEisModelPrices', () => {
  it('returns the live catalog when it can be read', async () => {
    const result = await getEisModelPrices({ fetchFn: respondWith(JSON.stringify(catalog)), now });
    expect(result).toMatchObject({ source: 'catalog', fetchedAt: now.toISOString() });
    expect(result.version).toBe(getPriceTableVersion(result.prices));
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
      version: getPriceTableVersion(EIS_MODEL_PRICES),
      snapshotDate: PRICE_SNAPSHOT_DATE,
      error: 'network down',
    });
  });
});
