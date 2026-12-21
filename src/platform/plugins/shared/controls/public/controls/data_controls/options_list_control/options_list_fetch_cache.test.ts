/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import type { IDslSearchResult, IEsqlSearchResult } from '@kbn/search-types';
import { dataService } from '../../../services/kibana_services';
import { emptyDslResponse, setStubKibanaServices } from '../../../services/mocks';
import { OptionsListFetchCache } from './options_list_fetch_cache';

const esqlResponse = (values: string[]): IEsqlSearchResult => ({
  rawResponse: { columns: [{ name: 'host', type: 'keyword' }], values: values.map((v) => [v]) },
});

describe('OptionsListFetchCache', () => {
  let dslSpy: jest.SpyInstance;
  let esqlSpy: jest.SpyInstance;

  beforeAll(() => {
    setStubKibanaServices();
  });

  beforeEach(() => {
    dslSpy = jest.spyOn(dataService.search, 'dsl').mockResolvedValue({
      rawResponse: {
        ...emptyDslResponse.rawResponse,
        aggregations: {
          suggestions: { buckets: [{ key: 'a', doc_count: 3 }] },
          unique_terms: { value: 1 },
        },
      },
    });
    esqlSpy = jest.spyOn(dataService.search, 'esql').mockResolvedValue(esqlResponse(['a']));
  });

  afterEach(() => {
    dslSpy.mockRestore();
    esqlSpy.mockRestore();
  });

  const phraseFilter = (field: string, value: string) => ({
    bool: {
      filter: [{ match_phrase: { [field]: value } }],
      must: [],
      must_not: [],
      should: [],
    },
  });

  const baseEsqlRequest = (overrides: Record<string, unknown> = {}) => ({
    kind: 'esql' as const,
    esql: 'FROM logs | KEEP host',
    timeRange: { from: 'now-15m', to: 'now' },
    searchString: '',
    selectedOptions: [],
    esqlVariables: [],
    ...overrides,
  });

  const baseDslRequest = (overrides: Record<string, unknown> = {}) => ({
    kind: 'dsl' as const,
    index: 'logs-*',
    fieldName: 'host',
    size: 10,
    sort: { by: '_count' as const, direction: 'desc' as const },
    searchString: '',
    searchTechnique: 'prefix' as const,
    selectedOptions: [],
    ...overrides,
  });

  it('fetches and validates DSL suggestions in the dashboard session', async () => {
    const cache = new OptionsListFetchCache();
    const { signal } = new AbortController();
    const filters = [phraseFilter('environment', 'prod')];
    const request = baseDslRequest({ filters, selectedOptions: ['a'], projectRouting: '_alias:*' });

    const response = await cache.runFetchRequest(request, signal, undefined, 'session-1');

    expect(dslSpy).toHaveBeenCalledWith(
      expect.objectContaining({
        index: 'logs-*',
        projectRouting: '_alias:*',
        size: 0,
        query: { bool: { filter: filters } },
        aggs: expect.objectContaining({
          suggestions: expect.anything(),
          globalValidation: expect.anything(),
        }),
        timeout: '1000ms',
        terminate_after: 100000,
        trackTotalHits: false,
      }),
      expect.objectContaining({ sessionId: 'session-1', abortSignal: signal })
    );
    expect(response).toEqual({
      suggestions: [{ value: 'a', docCount: 3 }],
      totalCardinality: 1,
      invalidSelections: [],
      isPartial: false,
    });
  });

  it('runs the same DSL request again for a new dashboard session', async () => {
    const cache = new OptionsListFetchCache();
    const { signal } = new AbortController();

    await cache.runFetchRequest(baseDslRequest(), signal, undefined, 'session-1');
    await cache.runFetchRequest(baseDslRequest(), signal, undefined, 'session-2');

    expect(dslSpy).toHaveBeenLastCalledWith(
      expect.anything(),
      expect.objectContaining({ sessionId: 'session-2' })
    );
  });

  it.each([
    { action: 'typing', overrides: { searchString: 'host' } },
    { action: 'loading more', overrides: { size: 20 } },
  ])('keeps DSL requests for $action out of the dashboard session', async ({ overrides }) => {
    const cache = new OptionsListFetchCache();
    const { signal } = new AbortController();

    await cache.runFetchRequest(baseDslRequest(overrides), signal, undefined, 'session-1');

    expect(dslSpy.mock.calls[0][1].sessionId).toBeUndefined();
  });

  it('fetches DSL suggestions independently when restoring a background search', async () => {
    const cache = new OptionsListFetchCache();
    const { signal } = new AbortController();
    jest.mocked(dataService.search.session.getSearchOptions).mockReturnValueOnce({
      sessionId: 'stored',
      isRestore: true,
      isStored: true,
    });

    await cache.runFetchRequest(baseDslRequest(), signal, undefined, 'stored');

    expect(dslSpy.mock.calls[0][1].sessionId).toBeUndefined();
  });

  it('omits both autocomplete limits when the control can run past the timeout', async () => {
    const cache = new OptionsListFetchCache();
    const request = baseDslRequest({ runPastTimeout: true });

    await cache.runFetchRequest(request, new AbortController().signal);

    const [params] = dslSpy.mock.calls[0];
    expect(params).not.toHaveProperty('timeout');
    expect(params).not.toHaveProperty('terminate_after');
  });

  it('does not reuse the search interceptor fallback from the local DSL cache', async () => {
    const cache = new OptionsListFetchCache();
    const { signal } = new AbortController();
    dslSpy.mockResolvedValueOnce({
      rawResponse: {
        is_running: false,
        columns: [],
        values: [],
        took: 0,
        timed_out: false,
        _shards: { total: 0, successful: 0, failed: 0 },
        hits: { hits: [] },
      },
    } as IDslSearchResult);

    const response = await cache.runFetchRequest(baseDslRequest(), signal);
    expect(response).toMatchObject({ isPartial: true, suggestions: [] });

    await cache.runFetchRequest(baseDslRequest(), signal);
    expect(dslSpy).toHaveBeenCalledTimes(2);
  });

  it('does not reuse an empty timeout response from the local DSL cache', async () => {
    const cache = new OptionsListFetchCache();
    const { signal } = new AbortController();
    dslSpy.mockResolvedValueOnce({
      rawResponse: { ...emptyDslResponse.rawResponse, timed_out: true },
    });

    const response = await cache.runFetchRequest(baseDslRequest(), signal);
    expect(response).toMatchObject({ isPartial: true, suggestions: [] });

    await cache.runFetchRequest(baseDslRequest(), signal);
    expect(dslSpy).toHaveBeenCalledTimes(2);
  });

  it('runs ES|QL requests in the browser with the pre-built filter', async () => {
    const cache = new OptionsListFetchCache();
    const filter = phraseFilter('host', 'mainframe');

    await cache.runFetchRequest(baseEsqlRequest({ filter }), new AbortController().signal);

    expect(dslSpy).not.toHaveBeenCalled();
    expect(esqlSpy).toHaveBeenCalledWith(
      expect.objectContaining({ query: 'FROM logs | KEEP host', filter }),
      expect.objectContaining({ abortSignal: expect.any(AbortSignal) })
    );
  });

  it('refetches when the filter changes between calls', async () => {
    const cache = new OptionsListFetchCache();

    await cache.runFetchRequest(
      baseEsqlRequest({ filter: phraseFilter('host', 'mainframe') }),
      new AbortController().signal
    );
    await cache.runFetchRequest(
      baseEsqlRequest({ filter: phraseFilter('host', 'cloud') }),
      new AbortController().signal
    );

    expect(esqlSpy).toHaveBeenCalledTimes(2);
  });

  it('serves the cached response when called twice with the same filter', async () => {
    const cache = new OptionsListFetchCache();
    const filter = phraseFilter('host', 'mainframe');

    await cache.runFetchRequest(baseEsqlRequest({ filter }), new AbortController().signal);
    await cache.runFetchRequest(baseEsqlRequest({ filter }), new AbortController().signal);

    expect(esqlSpy).toHaveBeenCalledTimes(1);
  });

  it('refetches when the filter goes from undefined to a bool', async () => {
    const cache = new OptionsListFetchCache();

    await cache.runFetchRequest(
      baseEsqlRequest({ filter: undefined }),
      new AbortController().signal
    );
    await cache.runFetchRequest(
      baseEsqlRequest({ filter: phraseFilter('host', 'mainframe') }),
      new AbortController().signal
    );

    expect(esqlSpy).toHaveBeenCalledTimes(2);
  });

  describe('CPS project routing', () => {
    it('refetches when the DSL project routing changes between calls', async () => {
      const cache = new OptionsListFetchCache();

      await cache.runFetchRequest(
        baseDslRequest({ projectRouting: '_alias:_origin' }),
        new AbortController().signal
      );
      await cache.runFetchRequest(
        baseDslRequest({ projectRouting: '_alias:*' }),
        new AbortController().signal
      );

      expect(dslSpy).toHaveBeenCalledTimes(2);
    });

    it('serves the cached response when the DSL project routing is unchanged', async () => {
      const cache = new OptionsListFetchCache();

      await cache.runFetchRequest(
        baseDslRequest({ projectRouting: '_alias:*' }),
        new AbortController().signal
      );
      await cache.runFetchRequest(
        baseDslRequest({ projectRouting: '_alias:*' }),
        new AbortController().signal
      );

      expect(dslSpy).toHaveBeenCalledTimes(1);
    });

    it('refetches when the ES|QL project routing changes between calls', async () => {
      const cache = new OptionsListFetchCache();

      await cache.runFetchRequest(
        baseEsqlRequest({ projectRouting: '_alias:_origin' }),
        new AbortController().signal
      );
      await cache.runFetchRequest(
        baseEsqlRequest({ projectRouting: '_alias:*' }),
        new AbortController().signal
      );

      expect(esqlSpy).toHaveBeenCalledTimes(2);
    });
  });

  describe('ignoreValidations', () => {
    it('returns the selections missing from the ES|QL values as invalidSelections', async () => {
      esqlSpy.mockResolvedValueOnce(esqlResponse(['mainframe']));
      const cache = new OptionsListFetchCache();

      const response = (await cache.runFetchRequest(
        baseEsqlRequest({
          selectedOptions: ['mainframe', 'cloud'],
          ignoreValidations: false,
        }),
        new AbortController().signal
      )) as { invalidSelections: unknown[] };

      expect(response.invalidSelections).toEqual(['cloud']);
    });

    it('refetches when ignoreValidations is toggled so cache stays consistent', async () => {
      const cache = new OptionsListFetchCache();
      const selectedOptions = ['mainframe', 'cloud'];

      await cache.runFetchRequest(
        baseEsqlRequest({ selectedOptions, ignoreValidations: false }),
        new AbortController().signal
      );
      await cache.runFetchRequest(
        baseEsqlRequest({ selectedOptions, ignoreValidations: true }),
        new AbortController().signal
      );

      expect(esqlSpy).toHaveBeenCalledTimes(2);
    });

    it('caches across selection changes when validations are ignored', async () => {
      const cache = new OptionsListFetchCache();

      await cache.runFetchRequest(
        baseEsqlRequest({ selectedOptions: ['mainframe'], ignoreValidations: true }),
        new AbortController().signal
      );
      await cache.runFetchRequest(
        baseEsqlRequest({ selectedOptions: ['cloud'], ignoreValidations: true }),
        new AbortController().signal
      );

      expect(esqlSpy).toHaveBeenCalledTimes(1);
    });
  });
});
