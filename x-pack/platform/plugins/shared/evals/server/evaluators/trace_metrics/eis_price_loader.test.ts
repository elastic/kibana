/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { loggingSystemMock } from '@kbn/core-logging-server-mocks';
import {
  EIS_MODEL_PRICES,
  getPriceTableVersion,
  PRICE_SNAPSHOT_DATE,
  type EisModelPrices,
} from '@kbn/eis-model-pricing';
import {
  CATALOG_PRICES_TTL_MS,
  createEisPriceLoader,
  FAILED_FETCH_RETRY_MS,
} from './eis_price_loader';

const CATALOG_FETCHED_AT = '2026-12-16T00:00:00.000Z';
const CATALOG: EisModelPrices = {
  source: 'catalog',
  prices: EIS_MODEL_PRICES,
  version: 'catalog-version',
  fetchedAt: CATALOG_FETCHED_AT,
};
const SNAPSHOT_ERROR = 'getaddrinfo ENOTFOUND cloud.elastic.co';
const SNAPSHOT: EisModelPrices = {
  source: 'snapshot',
  prices: EIS_MODEL_PRICES,
  version: getPriceTableVersion(EIS_MODEL_PRICES),
  snapshotDate: PRICE_SNAPSHOT_DATE,
  error: SNAPSHOT_ERROR,
};

describe('createEisPriceLoader', () => {
  const log = loggingSystemMock.createLogger();
  let time = 0;
  const now = () => time;

  beforeEach(() => {
    time = 0;
    jest.clearAllMocks();
  });

  it('reuses the live catalog until it is a day old', async () => {
    const fetchPrices = jest.fn().mockResolvedValue(CATALOG);
    const loadPrices = createEisPriceLoader({ fetchPrices, now });

    await expect(loadPrices(log)).resolves.toBe(CATALOG);
    time = CATALOG_PRICES_TTL_MS - 1;
    await loadPrices(log);
    expect(fetchPrices).toHaveBeenCalledTimes(1);

    time = CATALOG_PRICES_TTL_MS;
    await loadPrices(log);
    expect(fetchPrices).toHaveBeenCalledTimes(2);
  });

  it('tries the catalog again an hour after falling back to the snapshot', async () => {
    const fetchPrices = jest.fn().mockResolvedValueOnce(SNAPSHOT).mockResolvedValue(CATALOG);
    const loadPrices = createEisPriceLoader({ fetchPrices, now });

    await expect(loadPrices(log)).resolves.toBe(SNAPSHOT);
    expect(log.warn).toHaveBeenCalledWith(
      `Could not read the EIS price catalog (${SNAPSHOT_ERROR}); pricing with the ${PRICE_SNAPSHOT_DATE} snapshot`
    );
    time = FAILED_FETCH_RETRY_MS - 1;
    await expect(loadPrices(log)).resolves.toBe(SNAPSHOT);

    time = FAILED_FETCH_RETRY_MS;
    await expect(loadPrices(log)).resolves.toBe(CATALOG);
    expect(fetchPrices).toHaveBeenCalledTimes(2);
  });

  it('keeps the last catalog when a refresh fails, and retries an hour later', async () => {
    const fetchPrices = jest
      .fn()
      .mockResolvedValueOnce(CATALOG)
      .mockResolvedValueOnce(SNAPSHOT)
      .mockResolvedValue(CATALOG);
    const loadPrices = createEisPriceLoader({ fetchPrices, now });

    await loadPrices(log);
    time = CATALOG_PRICES_TTL_MS;
    await expect(loadPrices(log)).resolves.toBe(CATALOG);
    expect(log.warn).toHaveBeenCalledWith(
      `Could not read the EIS price catalog (${SNAPSHOT_ERROR}); pricing with the catalog fetched at ${CATALOG_FETCHED_AT}`
    );

    time = CATALOG_PRICES_TTL_MS + FAILED_FETCH_RETRY_MS - 1;
    await loadPrices(log);
    expect(fetchPrices).toHaveBeenCalledTimes(2);

    time = CATALOG_PRICES_TTL_MS + FAILED_FETCH_RETRY_MS;
    await loadPrices(log);
    expect(fetchPrices).toHaveBeenCalledTimes(3);
  });

  it('shares one fetch between concurrent evaluations', async () => {
    const fetchPrices = jest.fn().mockResolvedValue(CATALOG);
    const loadPrices = createEisPriceLoader({ fetchPrices, now });

    await Promise.all([loadPrices(log), loadPrices(log), loadPrices(log)]);

    expect(fetchPrices).toHaveBeenCalledTimes(1);
  });
});
