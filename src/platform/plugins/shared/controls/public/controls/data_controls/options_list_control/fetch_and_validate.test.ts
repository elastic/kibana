/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import type { Subscription } from 'rxjs';
import { BehaviorSubject, Subject } from 'rxjs';
import type {
  OptionsListSearchTechnique,
  OptionsListSelection,
  OptionsListSortingType,
} from '@kbn/controls-schemas';

import { coreServices, dataService } from '../../../services/kibana_services';
import { setStubKibanaServices } from '../../../services/mocks';
import type { FilterableField, FilterableSource } from '@kbn/data-source';

import type { ValuesSourceFetchPlan } from '../types';
import { fetchAndValidate$ } from './fetch_and_validate';

const phraseFilter = (field: string, value: string) =>
  ({
    meta: { type: 'phrase', key: field, params: { query: value } },
    query: { match_phrase: { [field]: value } },
  }) as any;

const buildApi = ({
  filters$,
  parentQuery$,
  projectRouting$,
  searchSessionId$,
}: {
  filters$: BehaviorSubject<unknown>;
  parentQuery$: BehaviorSubject<unknown>;
  projectRouting$?: BehaviorSubject<string | undefined>;
  searchSessionId$?: BehaviorSubject<string | undefined>;
}) => {
  const parentApi = {
    filters$,
    query$: parentQuery$,
    timeRange$: new BehaviorSubject({ from: 'now-15m', to: 'now' }),
    ...(projectRouting$ ? { projectRouting$ } : {}),
    ...(searchSessionId$ ? { searchSessionId$, requestSearchSessionId: jest.fn() } : {}),
  };
  return {
    parentApi,
    uuid: 'test-uuid',
    loadMoreSubject: new Subject<void>(),
    loadingSuggestions$: new BehaviorSubject<boolean>(false),
    debouncedSearchString: new BehaviorSubject<string>(''),
    dataSources$: new BehaviorSubject<unknown>(undefined),
    field$: new BehaviorSubject<unknown>(undefined),
    valuesSourceFetchPlan$: new BehaviorSubject<ValuesSourceFetchPlan | undefined>({
      fetchMode: 'esql',
      query: 'FROM logs | KEEP host',
    }),
    useGlobalFilters$: new BehaviorSubject<boolean>(true),
    ignoreValidations$: new BehaviorSubject<boolean>(false),
  } as any;
};

describe('fetchAndValidate$ ES|QL filter wiring', () => {
  let fetchSpy: jest.SpyInstance;

  beforeAll(() => {
    setStubKibanaServices();
  });

  beforeEach(() => {
    fetchSpy = jest.spyOn(dataService.search, 'esql').mockResolvedValue({
      rawResponse: { columns: [{ name: 'host', type: 'keyword' }], values: [] },
    });
  });

  afterEach(() => {
    fetchSpy.mockRestore();
  });

  it('refetches with the new pre-filter when dashboard filters change', async () => {
    const filters$ = new BehaviorSubject<unknown>([]);
    const parentQuery$ = new BehaviorSubject<unknown>(undefined);
    const api = buildApi({ filters$, parentQuery$ });

    const requestSize$ = new BehaviorSubject<number>(10);
    const runPastTimeout$ = new BehaviorSubject<boolean>(false);
    const selectedOptions$ = new BehaviorSubject<unknown[]>([]);
    const searchTechnique$ = new BehaviorSubject<'wildcard' | 'prefix' | 'exact'>('wildcard');
    const sort$ = new BehaviorSubject<unknown>({ by: '_count', direction: 'desc' });

    const { suggestions$ } = fetchAndValidate$({
      api,
      requestSize$: requestSize$ as any,
      runPastTimeout$: runPastTimeout$ as any,
      selectedOptions$: selectedOptions$ as any,
      searchTechnique$: searchTechnique$ as any,
      sort$: sort$ as any,
    });
    const subscription = suggestions$.subscribe(() => {});

    await new Promise((resolve) => setTimeout(resolve, 200));
    expect(fetchSpy).toHaveBeenCalledTimes(1);
    const [firstParams] = fetchSpy.mock.calls[0];
    expect(firstParams.filter).toBeUndefined();

    filters$.next([phraseFilter('host', 'mainframe')]);
    await new Promise((resolve) => setTimeout(resolve, 200));

    expect(fetchSpy).toHaveBeenCalledTimes(2);
    const [secondParams] = fetchSpy.mock.calls[1];
    expect(secondParams.filter).toBeDefined();
    expect(JSON.stringify(secondParams.filter)).toContain('mainframe');

    subscription.unsubscribe();
  }, 10000);

  it('waits for the fetch plan, and fetches with its query when it is published', async () => {
    const api = buildApi({
      filters$: new BehaviorSubject<unknown>([]),
      parentQuery$: new BehaviorSubject<unknown>(undefined),
    });
    api.valuesSourceFetchPlan$.next(undefined);

    const { suggestions$ } = fetchAndValidate$({
      api,
      requestSize$: new BehaviorSubject<number>(10) as any,
      runPastTimeout$: new BehaviorSubject<boolean>(false) as any,
      selectedOptions$: new BehaviorSubject<unknown[]>([]) as any,
      searchTechnique$: new BehaviorSubject<'wildcard' | 'prefix' | 'exact'>('wildcard') as any,
      sort$: new BehaviorSubject<unknown>({ by: '_count', direction: 'desc' }) as any,
    });
    const emitted: unknown[] = [];
    const subscription = suggestions$.subscribe((result) => emitted.push(result));

    await new Promise((resolve) => setTimeout(resolve, 200));

    expect(fetchSpy).not.toHaveBeenCalled();
    expect(emitted).toEqual([{ suggestions: [], totalCardinality: 0, isPartial: false }]);

    api.valuesSourceFetchPlan$.next({ fetchMode: 'esql', query: 'FROM logs-*\n| STATS BY host' });
    await new Promise((resolve) => setTimeout(resolve, 200));

    expect(fetchSpy).toHaveBeenCalledTimes(1);
    expect(fetchSpy.mock.calls[0][0]).toMatchObject({ query: 'FROM logs-*\n| STATS BY host' });
    subscription.unsubscribe();
  }, 10000);

  it('forwards the parent CPS project routing into the ES|QL search', async () => {
    const filters$ = new BehaviorSubject<unknown>([]);
    const parentQuery$ = new BehaviorSubject<unknown>(undefined);
    const projectRouting$ = new BehaviorSubject<string | undefined>('_alias:*');
    const api = buildApi({ filters$, parentQuery$, projectRouting$ });

    const requestSize$ = new BehaviorSubject<number>(10);
    const runPastTimeout$ = new BehaviorSubject<boolean>(false);
    const selectedOptions$ = new BehaviorSubject<unknown[]>([]);
    const searchTechnique$ = new BehaviorSubject<'wildcard' | 'prefix' | 'exact'>('wildcard');
    const sort$ = new BehaviorSubject<unknown>({ by: '_count', direction: 'desc' });

    const { suggestions$ } = fetchAndValidate$({
      api,
      requestSize$: requestSize$ as any,
      runPastTimeout$: runPastTimeout$ as any,
      selectedOptions$: selectedOptions$ as any,
      searchTechnique$: searchTechnique$ as any,
      sort$: sort$ as any,
    });
    const subscription = suggestions$.subscribe(() => {});

    await new Promise((resolve) => setTimeout(resolve, 200));

    expect(fetchSpy).toHaveBeenCalledTimes(1);
    expect(fetchSpy.mock.calls[0][0].projectRouting).toBe('_alias:*');

    subscription.unsubscribe();
  }, 10000);

  it('runs the ES|QL search in the parent search session', async () => {
    const api = buildApi({
      filters$: new BehaviorSubject<unknown>([]),
      parentQuery$: new BehaviorSubject<unknown>(undefined),
      searchSessionId$: new BehaviorSubject<string | undefined>('session-1'),
    });

    const { suggestions$ } = fetchAndValidate$({
      api,
      requestSize$: new BehaviorSubject<number>(10),
      runPastTimeout$: new BehaviorSubject<boolean | undefined>(false),
      selectedOptions$: new BehaviorSubject<OptionsListSelection[] | undefined>([]),
      searchTechnique$: new BehaviorSubject<OptionsListSearchTechnique | undefined>('wildcard'),
      sort$: new BehaviorSubject<OptionsListSortingType | undefined>({
        by: '_count',
        direction: 'desc',
      }),
    });
    const subscription = suggestions$.subscribe(() => {});

    await new Promise((resolve) => setTimeout(resolve, 200));

    expect(fetchSpy).toHaveBeenCalledTimes(1);
    expect(fetchSpy.mock.calls[0][1].sessionId).toBe('session-1');

    subscription.unsubscribe();
  }, 10000);

  it('unsubscribing aborts a request that is still in flight', async () => {
    // The fetch never settles, so the request is still running when the subscriber leaves.
    fetchSpy.mockImplementation(() => new Promise(() => {}));
    const api = buildApi({
      filters$: new BehaviorSubject<unknown>([]),
      parentQuery$: new BehaviorSubject<unknown>(undefined),
    });

    const { suggestions$ } = fetchAndValidate$({
      api,
      requestSize$: new BehaviorSubject<number>(10) as any,
      runPastTimeout$: new BehaviorSubject<boolean>(false) as any,
      selectedOptions$: new BehaviorSubject<unknown[]>([]) as any,
      searchTechnique$: new BehaviorSubject<'wildcard' | 'prefix' | 'exact'>('wildcard') as any,
      sort$: new BehaviorSubject<unknown>({ by: '_count', direction: 'desc' }) as any,
    });
    const emitted: unknown[] = [];
    const subscription = suggestions$.subscribe((result) => emitted.push(result));

    await new Promise((resolve) => setTimeout(resolve, 200));

    expect(fetchSpy).toHaveBeenCalledTimes(1);
    expect(emitted).toEqual([]);
    const signal: AbortSignal = fetchSpy.mock.calls[0][1].abortSignal;
    expect(signal.aborted).toBe(false);

    subscription.unsubscribe();
    expect(signal.aborted).toBe(true);
  }, 10000);

  describe('cancellation', () => {
    let filters$: BehaviorSubject<unknown>;
    let cancelRequests: () => void;
    let subscription: Subscription;

    beforeEach(async () => {
      filters$ = new BehaviorSubject<unknown>([]);
      const parentQuery$ = new BehaviorSubject<unknown>(undefined);
      const api = buildApi({ filters$, parentQuery$ });

      const requestSize$ = new BehaviorSubject<number>(10);
      const runPastTimeout$ = new BehaviorSubject<boolean>(false);
      const selectedOptions$ = new BehaviorSubject<unknown[]>([]);
      const searchTechnique$ = new BehaviorSubject<'wildcard' | 'prefix' | 'exact'>('wildcard');
      const sort$ = new BehaviorSubject<unknown>({ by: '_count', direction: 'desc' });

      const result = fetchAndValidate$({
        api,
        requestSize$: requestSize$ as any,
        runPastTimeout$: runPastTimeout$ as any,
        selectedOptions$: selectedOptions$ as any,
        searchTechnique$: searchTechnique$ as any,
        sort$: sort$ as any,
      });

      cancelRequests = result.cancelRequests;
      subscription = result.suggestions$.subscribe(() => {});

      await new Promise((resolve) => setTimeout(resolve, 200));
    });

    afterEach(() => {
      subscription.unsubscribe();
    });

    it('should pass AbortSignal to the ES|QL search', () => {
      expect(fetchSpy).toHaveBeenCalled();
      const searchOptions = fetchSpy.mock.calls[0][1];
      expect(searchOptions.abortSignal).toBeInstanceOf(AbortSignal);
      expect(searchOptions.abortSignal.aborted).toBe(false);
    });

    it('should abort previous request when new request starts', async () => {
      expect(fetchSpy).toHaveBeenCalledTimes(1);
      const firstSignal: AbortSignal = fetchSpy.mock.calls[0][1].abortSignal;
      expect(firstSignal.aborted).toBe(false);

      filters$.next([phraseFilter('host', 'mainframe')]);
      await new Promise((resolve) => setTimeout(resolve, 200));

      expect(firstSignal.aborted).toBe(true);
    }, 10000);

    it('cancelRequests() should abort in-flight request', () => {
      expect(fetchSpy).toHaveBeenCalledTimes(1);
      const signal: AbortSignal = fetchSpy.mock.calls[0][1].abortSignal;
      expect(signal.aborted).toBe(false);

      cancelRequests();
      expect(signal.aborted).toBe(true);
    });
  });
});

describe('fetchAndValidate$ execution context', () => {
  let httpFetchSpy: jest.SpyInstance;

  beforeAll(() => {
    setStubKibanaServices();
  });

  beforeEach(() => {
    httpFetchSpy = jest.spyOn(coreServices.http, 'fetch').mockResolvedValue({
      suggestions: [],
      totalCardinality: 0,
    });
  });

  afterEach(() => {
    httpFetchSpy.mockRestore();
  });

  const dslDataSource: FilterableSource = {
    id: 'data-view-id',
    title: 'logs-*',
    fields: [],
    getFieldByName: () => undefined,
    isTimeBased: () => false,
  };
  const dslField: FilterableField = { name: 'host', type: 'string', toSpec: () => ({}) as any };

  /** Runs one fetch and returns the `context` option that was passed to `http.fetch`. */
  const getFetchContext = async ({
    parentExecutionContext,
    title,
    defaultTitle,
  }: {
    parentExecutionContext?: Record<string, unknown>;
    title?: string;
    defaultTitle?: string;
  } = {}) => {
    const api = buildApi({
      filters$: new BehaviorSubject<unknown>([]),
      parentQuery$: new BehaviorSubject<unknown>(undefined),
    });
    // the execution context is only sent by the DSL route, so give the control a DSL plan with a usable field
    api.valuesSourceFetchPlan$.next({ fetchMode: 'dsl' });
    api.dataSources$.next([dslDataSource]);
    api.field$.next(dslField);
    api.parentApi.executionContext = parentExecutionContext;
    api.title$ = new BehaviorSubject<string | undefined>(title);
    api.defaultTitle$ = new BehaviorSubject<string | undefined>(defaultTitle);

    const { suggestions$ } = fetchAndValidate$({
      api,
      requestSize$: new BehaviorSubject<number>(10) as any,
      runPastTimeout$: new BehaviorSubject<boolean>(false) as any,
      selectedOptions$: new BehaviorSubject<unknown[]>([]) as any,
      searchTechnique$: new BehaviorSubject<'wildcard' | 'prefix' | 'exact'>('wildcard') as any,
      sort$: new BehaviorSubject<unknown>({ by: '_count', direction: 'desc' }) as any,
    });
    const subscription = suggestions$.subscribe(() => {});
    await new Promise((resolve) => setTimeout(resolve, 200));
    subscription.unsubscribe();

    expect(httpFetchSpy).toHaveBeenCalledTimes(1);
    return httpFetchSpy.mock.calls[0][1].context;
  };

  const controlContext = (description: string) => ({
    type: 'control',
    name: 'optionsList',
    id: 'test-uuid',
    description,
  });

  it('nests the control context under the parent execution context', async () => {
    const parentExecutionContext = { type: 'dashboard', name: 'dashboards', id: 'dash-1' };

    expect(await getFetchContext({ parentExecutionContext, title: 'My control' })).toEqual({
      ...parentExecutionContext,
      child: controlContext('My control'),
    });
  });

  it('sends only the control context when the parent has no execution context', async () => {
    expect(await getFetchContext({ title: 'My control' })).toEqual(controlContext('My control'));
  });

  it.each([
    {
      case: 'the title',
      title: 'My control',
      defaultTitle: 'agent.keyword',
      expected: 'My control',
    },
    {
      case: 'the default title',
      title: undefined,
      defaultTitle: 'agent.keyword',
      expected: 'agent.keyword',
    },
    { case: 'an empty string', title: undefined, defaultTitle: undefined, expected: '' },
  ])('uses $case as the description', async ({ title, defaultTitle, expected }) => {
    expect(await getFetchContext({ title, defaultTitle })).toEqual(controlContext(expected));
  });

  it('sends the same context with ES|QL searches', async () => {
    const esqlSpy = jest.spyOn(dataService.search, 'esql').mockResolvedValue({
      rawResponse: { columns: [{ name: 'host', type: 'keyword' }], values: [] },
    } as any);
    const parentExecutionContext = { type: 'dashboard', name: 'dashboards', id: 'dash-1' };
    const api = buildApi({
      filters$: new BehaviorSubject<unknown>([]),
      parentQuery$: new BehaviorSubject<unknown>(undefined),
    });
    api.parentApi.executionContext = parentExecutionContext;
    api.title$ = new BehaviorSubject<string | undefined>('My control');

    const { suggestions$ } = fetchAndValidate$({
      api,
      requestSize$: new BehaviorSubject<number>(10) as any,
      runPastTimeout$: new BehaviorSubject<boolean>(false) as any,
      selectedOptions$: new BehaviorSubject<unknown[]>([]) as any,
      searchTechnique$: new BehaviorSubject<'wildcard' | 'prefix' | 'exact'>('wildcard') as any,
      sort$: new BehaviorSubject<unknown>({ by: '_count', direction: 'desc' }) as any,
    });
    const subscription = suggestions$.subscribe(() => {});
    await new Promise((resolve) => setTimeout(resolve, 200));
    subscription.unsubscribe();

    expect(esqlSpy).toHaveBeenCalledTimes(1);
    expect(esqlSpy.mock.calls[0][1]?.executionContext).toEqual({
      ...parentExecutionContext,
      child: controlContext('My control'),
    });
    esqlSpy.mockRestore();
  });
});

describe('fetchAndValidate$ validation setting', () => {
  let httpFetchSpy: jest.SpyInstance;

  beforeAll(() => {
    setStubKibanaServices();
  });

  beforeEach(() => {
    httpFetchSpy = jest.spyOn(coreServices.http, 'fetch').mockResolvedValue({
      suggestions: [],
      totalCardinality: 0,
    });
  });

  afterEach(() => {
    httpFetchSpy.mockRestore();
  });

  it('refetches with the new setting when validation is switched off', async () => {
    const api = buildApi({
      filters$: new BehaviorSubject<unknown>([]),
      parentQuery$: new BehaviorSubject<unknown>(undefined),
    });
    api.valuesSourceFetchPlan$.next({ fetchMode: 'dsl' });
    api.dataSources$.next([
      {
        id: 'data-view-id',
        title: 'logs-*',
        fields: [],
        getFieldByName: () => undefined,
        isTimeBased: () => false,
      } as FilterableSource,
    ]);
    api.field$.next({ name: 'host', type: 'string', toSpec: () => ({}) } as FilterableField);

    const { suggestions$ } = fetchAndValidate$({
      api,
      requestSize$: new BehaviorSubject<number>(10) as any,
      runPastTimeout$: new BehaviorSubject<boolean>(false) as any,
      selectedOptions$: new BehaviorSubject<unknown[]>(['mainframe']) as any,
      searchTechnique$: new BehaviorSubject<'wildcard' | 'prefix' | 'exact'>('wildcard') as any,
      sort$: new BehaviorSubject<unknown>({ by: '_count', direction: 'desc' }) as any,
    });
    const subscription = suggestions$.subscribe(() => {});

    await new Promise((resolve) => setTimeout(resolve, 200));
    expect(httpFetchSpy).toHaveBeenCalledTimes(1);
    expect(JSON.parse(httpFetchSpy.mock.calls[0][1].body).ignoreValidations).toBe(false);

    api.ignoreValidations$.next(true);
    await new Promise((resolve) => setTimeout(resolve, 200));

    expect(httpFetchSpy).toHaveBeenCalledTimes(2);
    expect(JSON.parse(httpFetchSpy.mock.calls[1][1].body).ignoreValidations).toBe(true);

    subscription.unsubscribe();
  }, 10000);
});
