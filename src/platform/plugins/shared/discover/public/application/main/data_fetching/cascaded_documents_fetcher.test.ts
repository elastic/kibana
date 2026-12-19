/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { buildDataTableRecord, type DataTableRecord } from '@kbn/discover-utils';
import { createMockEsqlSource } from '@kbn/data-source/src/__mocks__/esql_source.mock';
import { DataViewSource, type DataSource } from '@kbn/data-source';
import type { AggregateQuery } from '@kbn/es-query';
import { constructCascadeQuery, type SkippedAggregateFilter } from '@kbn/esql-utils';
import { apm } from '@elastic/apm-rum';
import { BehaviorSubject } from 'rxjs';
import { RequestAdapter } from '@kbn/inspector-plugin/public';
import { dataViewWithTimefieldMock } from '../../../__mocks__/data_view_with_timefield';
import { createDiscoverServicesMock } from '../../../__mocks__/services';
import { EMPTY_CONTEXT_AWARENESS_TOOLKIT } from '../../../context_awareness';
import type {
  CascadedDocumentsStateManager,
  FetchCascadedDocumentsParams,
} from './cascaded_documents_fetcher';
import { CascadedDocumentsFetcher } from './cascaded_documents_fetcher';
import { findPatterns } from '../components/find_patterns/find_patterns_query';
import { fetchEsql } from './fetch_esql';

jest.mock('./fetch_esql', () => ({
  fetchEsql: jest.fn(),
}));

jest.mock('@kbn/esql-utils', () => {
  const actual = jest.requireActual('@kbn/esql-utils');
  return {
    ...actual,
    constructCascadeQuery: jest.fn(actual.constructCascadeQuery),
  };
});

jest.mock('@elastic/apm-rum', () => ({
  apm: {
    captureError: jest.fn(),
  },
}));

const mockFetchEsql = jest.mocked(fetchEsql);
const mockConstructCascadeQuery = jest.mocked(constructCascadeQuery);
const mockApmCaptureError = jest.mocked(apm.captureError);
const createStateManager = (): CascadedDocumentsStateManager => {
  const recordsById = new Map<string, DataTableRecord[]>();
  return {
    getIsActiveInstance: jest.fn(() => true),
    getCascadedDocuments: jest.fn((nodeId: string) => recordsById.get(nodeId)),
    setCascadedDocuments: jest.fn(
      (
        nodeId: string,
        records: DataTableRecord[],
        _skippedAggregateFilters?: SkippedAggregateFilter[]
      ) => {
        recordsById.set(nodeId, records);
      }
    ),
  };
};

const createFetcher = (initialLeafSource?: DataSource, currentSource?: DataSource) => {
  const discoverServices = createDiscoverServicesMock();
  const scopedProfilesManager = discoverServices.profilesManager.createScopedProfilesManager({
    scopedEbtManager: discoverServices.ebtManager.createScopedEBTManager(),
    toolkit: EMPTY_CONTEXT_AWARENESS_TOOLKIT,
  });
  const stateManager = createStateManager();
  const currentDataSource$ = new BehaviorSubject<DataSource | undefined>(
    currentSource ?? createMockEsqlSource([], [], '@timestamp')
  );
  const cascadedLeafDataSource$ = new BehaviorSubject<DataSource | undefined>(initialLeafSource);

  return {
    stateManager,
    fetcher: new CascadedDocumentsFetcher(
      discoverServices,
      scopedProfilesManager,
      stateManager,
      currentDataSource$,
      cascadedLeafDataSource$
    ),
    scopedProfilesManager,
    discoverServices,
    currentDataSource$,
    cascadedLeafDataSource$,
  };
};

const createFetchParams = (
  overrides: Partial<FetchCascadedDocumentsParams> = {}
): FetchCascadedDocumentsParams => {
  return {
    nodeId: 'node-1',
    nodeType: 'leaf',
    nodePath: ['extension'],
    nodePathMap: { extension: 'png' },
    nodeAggregatedValues: { 'values(tags)': ['info'] },
    query: { esql: 'from logs | stats count by extension' },
    esqlVariables: undefined,
    dataView: dataViewWithTimefieldMock,
    timeRange: { from: 'now-15m', to: 'now' },
    esqlApproximation: false,
    ...overrides,
  };
};

describe('CascadedDocumentsFetcher', () => {
  beforeEach(() => {
    jest.clearAllMocks();
  });

  it('expands a Find patterns row with ordered matching on the original pipeline', async () => {
    const { fetcher } = createFetcher();
    const source = 'FROM logs | WHERE service == "api" | LIMIT 20';
    mockFetchEsql.mockResolvedValue({ records: [], dataSource: undefined });
    await fetcher.fetchCascadedDocuments(
      createFetchParams({
        query: { esql: findPatterns(source, 'message', '@timestamp', true) },
        nodePath: ['pattern'],
        nodePathMap: { pattern: '.*?connection.+?failed.*?' },
      })
    );

    const { query } = mockFetchEsql.mock.calls[0][0];
    if (!('esql' in query)) throw new Error('Expected an ES|QL row query');
    const { esql } = query;
    expect(esql).toContain(
      source + '\n  | WHERE MATCH(TO_TEXT(TO_STRING(message)), "connection failed"'
    );
    expect(esql).toContain('LIKE TO_LOWER(TOP_SNIPPETS("*connection*failed*"');
    expect(esql).not.toContain('SET approximation');
  });

  it('uses the regular cascade query for a custom CATEGORIZE group named pattern', async () => {
    const { fetcher } = createFetcher();
    mockFetchEsql.mockResolvedValue({ records: [], dataSource: undefined });
    const query = { esql: 'FROM logs | STATS BY pattern = CATEGORIZE(message)' };
    await fetcher.fetchCascadedDocuments(
      createFetchParams({
        query,
        nodePath: ['pattern'],
        nodePathMap: { pattern: '.*?connection.+?failed.*?' },
      })
    );

    expect(mockConstructCascadeQuery).toHaveBeenCalledWith(expect.objectContaining({ query }));
  });

  it('returns cached records without fetching', async () => {
    const { stateManager, fetcher, cascadedLeafDataSource$ } = createFetcher();
    const cached = [buildDataTableRecord({ _id: '1', _index: 'logs' }, dataViewWithTimefieldMock)];

    stateManager.setCascadedDocuments('node-1', cached);

    const result = await fetcher.fetchCascadedDocuments(createFetchParams());

    expect(result).toBe(cached);
    expect(mockFetchEsql).not.toHaveBeenCalled();
    expect(mockConstructCascadeQuery).not.toHaveBeenCalled();
    expect(cascadedLeafDataSource$.getValue()).toBeUndefined();
  });

  it('persists skipped aggregate filters with the fetched records and notifies the caller only after fetch succeeds', async () => {
    const { fetcher, stateManager } = createFetcher();
    const records = [buildDataTableRecord({ _id: '1', _index: 'logs' }, dataViewWithTimefieldMock)];
    const onAggregateFilterSkipped = jest.fn();
    const skipped: SkippedAggregateFilter = {
      reason: 'over_cap',
      aggregate: 'vals',
      valueCount: 312,
      maxValues: 20,
    };
    const delay = Promise.withResolvers<{ records: DataTableRecord[]; dataSource: undefined }>();

    mockConstructCascadeQuery.mockImplementationOnce(({ operationConfiguration }) => {
      operationConfiguration?.onAggregateFilterSkipped?.(skipped);
      return { esql: 'from logs' };
    });
    mockFetchEsql.mockReturnValueOnce(delay.promise);

    const fetchPromise = fetcher.fetchCascadedDocuments(
      createFetchParams({
        nodeId: 'node-3',
        operationConfiguration: { onAggregateFilterSkipped },
      })
    );

    // before fetchEsql resolves, neither state nor telemetry should be emitted
    expect(stateManager.setCascadedDocuments).not.toHaveBeenCalled();
    expect(onAggregateFilterSkipped).not.toHaveBeenCalled();

    delay.resolve({ records, dataSource: undefined });
    await fetchPromise;

    expect(stateManager.setCascadedDocuments).toHaveBeenCalledWith('node-3', records, [skipped]);
    expect(onAggregateFilterSkipped).toHaveBeenCalledTimes(1);
    expect(onAggregateFilterSkipped).toHaveBeenCalledWith(skipped);
  });

  it('does not persist skipped aggregate filters or notify the caller when fetch fails or is aborted', async () => {
    const { fetcher, stateManager } = createFetcher();
    const onAggregateFilterSkipped = jest.fn();
    const skipped: SkippedAggregateFilter = {
      reason: 'over_cap',
      aggregate: 'vals',
      valueCount: 312,
      maxValues: 20,
    };

    mockConstructCascadeQuery.mockImplementationOnce(({ operationConfiguration }) => {
      operationConfiguration?.onAggregateFilterSkipped?.(skipped);
      return { esql: 'from logs' };
    });
    mockFetchEsql.mockRejectedValueOnce(new Error('network error'));

    await expect(
      fetcher.fetchCascadedDocuments(
        createFetchParams({
          nodeId: 'node-failed',
          operationConfiguration: { onAggregateFilterSkipped },
        })
      )
    ).rejects.toThrow('network error');

    expect(stateManager.setCascadedDocuments).not.toHaveBeenCalled();
    expect(onAggregateFilterSkipped).not.toHaveBeenCalled();
  });

  it('does not persist skipped aggregate filters or notify the caller when current source is not esql', async () => {
    const { fetcher, stateManager } = createFetcher(
      undefined,
      new DataViewSource(dataViewWithTimefieldMock)
    );
    const onAggregateFilterSkipped = jest.fn();
    const skipped: SkippedAggregateFilter = {
      reason: 'unsupported_field',
      aggregate: 'vals',
      valueCount: 4,
    };

    mockConstructCascadeQuery.mockImplementationOnce(({ operationConfiguration }) => {
      operationConfiguration?.onAggregateFilterSkipped?.(skipped);
      return { esql: 'from logs' };
    });

    const result = await fetcher.fetchCascadedDocuments(
      createFetchParams({
        nodeId: 'node-non-esql',
        operationConfiguration: { onAggregateFilterSkipped },
      })
    );

    expect(result).toEqual([]);
    expect(mockFetchEsql).not.toHaveBeenCalled();
    expect(stateManager.setCascadedDocuments).not.toHaveBeenCalled();
    expect(onAggregateFilterSkipped).not.toHaveBeenCalled();
  });

  it('constructs a cascade query, fetches records, and caches them', async () => {
    const extensionSource = createMockEsqlSource(
      [{ name: 'extension', type: 'string', source: 'esql-result' }],
      [],
      '@timestamp'
    );
    const {
      stateManager,
      fetcher,
      scopedProfilesManager,
      discoverServices,
      cascadedLeafDataSource$,
    } = createFetcher(undefined, extensionSource);
    const records = [buildDataTableRecord({ _id: '1', _index: 'logs' }, dataViewWithTimefieldMock)];
    const cascadeQuery: AggregateQuery = { esql: 'from logs' };
    const leafSource = createMockEsqlSource(
      [{ name: 'message', type: 'string', source: 'index' }],
      [],
      '@timestamp'
    );

    mockConstructCascadeQuery.mockReturnValueOnce(cascadeQuery);
    mockFetchEsql.mockResolvedValue({ records, dataSource: leafSource });

    const params = createFetchParams({ nodeId: 'node-2' });
    const result = await fetcher.fetchCascadedDocuments(params);

    expect(result).toEqual(records);
    expect(mockConstructCascadeQuery).toHaveBeenCalledWith({
      query: params.query,
      esqlVariables: params.esqlVariables,
      dataView: params.dataView,
      nodeType: params.nodeType,
      nodePath: params.nodePath,
      nodePathMap: params.nodePathMap,
      nodeAggregatedValues: params.nodeAggregatedValues,
      operationConfiguration: {
        onAggregateFilterSkipped: expect.any(Function),
        maxAggregateFilterValues: undefined,
      },
    });
    expect(mockFetchEsql).toHaveBeenCalledWith(
      expect.objectContaining({
        query: cascadeQuery,
        esqlVariables: params.esqlVariables,
        esqlSource: extensionSource,
        data: discoverServices.data,
        timeRange: params.timeRange,
        scopedProfilesManager,
        inspectorAdapters: {
          requests: expect.any(RequestAdapter),
        },
        inspectorConfig: {
          title: 'Cascade Row Data Query',
          description:
            'This request queries Elasticsearch to fetch the documents matching the value of the expanded cascade row.',
        },
      })
    );
    expect(cascadedLeafDataSource$.getValue()).toBe(leafSource);
    expect(stateManager.setCascadedDocuments).toHaveBeenCalledWith(params.nodeId, records, []);
  });

  it('forwards esqlApproximation to fetchEsql so cascade drill-downs match the active search mode', async () => {
    const { fetcher } = createFetcher();
    const cascadeQuery: AggregateQuery = { esql: 'from logs' };

    mockConstructCascadeQuery.mockReturnValueOnce(cascadeQuery);
    mockFetchEsql.mockResolvedValue({ records: [], dataSource: undefined });

    await fetcher.fetchCascadedDocuments(
      createFetchParams({ nodeId: 'node-approx', esqlApproximation: true })
    );

    expect(mockFetchEsql).toHaveBeenCalledWith(
      expect.objectContaining({
        esqlApproximation: true,
      })
    );
  });

  it('keeps the published leaf source when the fetched columns are unchanged', async () => {
    const extensionSource = createMockEsqlSource(
      [{ name: 'extension', type: 'string', source: 'esql-result' }],
      [],
      '@timestamp'
    );
    const publishedLeafSource = createMockEsqlSource(
      [{ name: 'extension', type: 'string', source: 'esql-result' }],
      [],
      '@timestamp'
    );
    const { stateManager, fetcher, cascadedLeafDataSource$ } = createFetcher(
      publishedLeafSource,
      extensionSource
    );
    const records = [buildDataTableRecord({ _id: '1', _index: 'logs' }, dataViewWithTimefieldMock)];
    const cascadeQuery: AggregateQuery = { esql: 'from logs' };

    mockConstructCascadeQuery.mockReturnValueOnce(cascadeQuery);
    mockFetchEsql.mockResolvedValue({ records, dataSource: extensionSource });

    await fetcher.fetchCascadedDocuments(createFetchParams({ nodeId: 'node-same-meta' }));

    expect(cascadedLeafDataSource$.getValue()).toBe(publishedLeafSource);
    expect(stateManager.setCascadedDocuments).toHaveBeenCalledWith('node-same-meta', records, []);
  });

  it('captures an error when the cascade query cannot be constructed', async () => {
    const { stateManager, fetcher, cascadedLeafDataSource$ } = createFetcher();

    mockConstructCascadeQuery.mockReturnValueOnce(undefined);

    const result = await fetcher.fetchCascadedDocuments(createFetchParams());

    expect(result).toEqual([]);
    expect(mockFetchEsql).not.toHaveBeenCalled();
    expect(cascadedLeafDataSource$.getValue()).toBeUndefined();
    expect(stateManager.setCascadedDocuments).not.toHaveBeenCalled();
    expect(mockApmCaptureError).toHaveBeenCalledWith(
      expect.objectContaining({ message: 'Failed to construct cascade query' })
    );
  });

  it('rejects when the request is aborted', async () => {
    const { fetcher } = createFetcher();
    const delay = Promise.withResolvers<void>();

    mockFetchEsql.mockImplementation(async ({ abortSignal }) => {
      await delay.promise;
      abortSignal?.throwIfAborted();
      return { records: [] };
    });

    const fetchPromise = fetcher.fetchCascadedDocuments(createFetchParams({ nodeId: 'node-3' }));

    fetcher.cancelFetch('node-3');
    delay.resolve();

    await expect(fetchPromise).rejects.toMatchObject({ name: 'AbortError' });
  });

  it('does not cancel fetches when the instance is inactive', async () => {
    const { stateManager, fetcher } = createFetcher();
    const delay = Promise.withResolvers<void>();
    const records = [buildDataTableRecord({ _id: '1', _index: 'logs' }, dataViewWithTimefieldMock)];
    let capturedSignal: AbortSignal | undefined;

    jest.mocked(stateManager.getIsActiveInstance).mockReturnValue(false);
    mockFetchEsql.mockImplementation(async ({ abortSignal }) => {
      capturedSignal = abortSignal;
      await delay.promise;
      abortSignal?.throwIfAborted();
      return { records };
    });

    const fetchPromise = fetcher.fetchCascadedDocuments(createFetchParams({ nodeId: 'node-6' }));

    fetcher.cancelFetch('node-6');
    delay.resolve();

    await expect(fetchPromise).resolves.toEqual(records);
    expect(capturedSignal).toBeDefined();
    expect(capturedSignal?.aborted).toBe(false);
    expect(stateManager.setCascadedDocuments).toHaveBeenCalledWith('node-6', records, []);
  });

  it('aborts all active fetches', async () => {
    const { fetcher } = createFetcher();
    const delay = Promise.withResolvers<void>();

    mockFetchEsql.mockImplementation(async ({ abortSignal }) => {
      await delay.promise;
      abortSignal?.throwIfAborted();
      return { records: [] };
    });

    const first = fetcher.fetchCascadedDocuments(createFetchParams({ nodeId: 'node-4' }));
    const second = fetcher.fetchCascadedDocuments(createFetchParams({ nodeId: 'node-5' }));

    fetcher.cancelAllFetches();
    delay.resolve();

    const results = await Promise.allSettled([first, second]);

    expect(results).toEqual([
      expect.objectContaining({
        status: 'rejected',
        reason: expect.objectContaining({ name: 'AbortError' }),
      }),
      expect.objectContaining({
        status: 'rejected',
        reason: expect.objectContaining({ name: 'AbortError' }),
      }),
    ]);
  });
});
