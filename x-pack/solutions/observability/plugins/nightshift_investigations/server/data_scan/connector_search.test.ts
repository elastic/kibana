/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { connectorDataScanSearch, unwrapSearchResponse } from './connector_search';
import { buildServicesSearch } from './queries';

const aggregations = { services: { buckets: [] } };

describe('connectorDataScanSearch', () => {
  it('sends the fixed search as the connector search sub-action and unwraps the answer', async () => {
    const execute = jest.fn(async () => ({
      status: 'ok' as const,
      data: { data: { aggregations } },
    }));
    const answer = await connectorDataScanSearch(execute)(buildServicesSearch(), {
      requestTimeout: 20_000,
      signal: new AbortController().signal,
    });
    expect(answer).toEqual({ aggregations });
    const [{ subAction, subActionParams }] = execute.mock.calls[0] as unknown as [
      { subAction: string; subActionParams: Record<string, unknown> },
    ];
    expect(subAction).toBe('search');
    expect(subActionParams).toMatchObject({
      index: 'traces-*,logs-*,metrics-*',
      size: 0,
      timeout: '20s',
      aggs: buildServicesSearch().aggs,
    });
    // Client-only flags are not part of the connector's input.
    expect(subActionParams).not.toHaveProperty('ignore_unavailable');
  });

  it('throws the connector message on an error answer', async () => {
    const search = connectorDataScanSearch(async () => ({ status: 'error', message: 'denied' }));
    await expect(
      search(
        { index: 'a', aggs: {} },
        { requestTimeout: 1000, signal: new AbortController().signal }
      )
    ).rejects.toThrow('denied');
  });

  it('stops waiting when the scan is stopped or the cluster is too slow', async () => {
    const never = () => new Promise<never>(() => {});
    const controller = new AbortController();
    const stopped = connectorDataScanSearch(never)(
      { index: 'a' },
      { requestTimeout: 1000, signal: controller.signal }
    );
    controller.abort();
    await expect(stopped).rejects.toThrow(/stopped/);
    await expect(
      connectorDataScanSearch(never)(
        { index: 'a' },
        { requestTimeout: 10, signal: new AbortController().signal }
      )
    ).rejects.toThrow(/too long/);
  });
});

describe('unwrapSearchResponse', () => {
  it('keeps a bare response and unwraps a wrapped one', () => {
    expect(unwrapSearchResponse({ aggregations })).toEqual({ aggregations });
    expect(unwrapSearchResponse({ status: 200, data: { aggregations } })).toEqual({ aggregations });
    expect(unwrapSearchResponse(undefined)).toBeUndefined();
  });
});
