/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import userEvent from '@testing-library/user-event';
import React from 'react';
import { act, screen, waitFor } from '@testing-library/react';
import type { AggregateQuery } from '@kbn/es-query';
import { coreMock } from '@kbn/core/public/mocks';
import { useFetchContext } from '@kbn/presentation-publishing';
import { ESQLVariableType } from '@kbn/esql-types';
import type { TypedLensSerializedState } from '@kbn/lens-common';
import type { DataView } from '@kbn/data-views-plugin/public';
import {
  mockDatasourceStates,
  renderWithReduxStore,
  mockVisualizationMap,
  mockDatasourceMap,
  mockDataPlugin,
} from '../../../mocks';
import { EditorFrameServiceProvider } from '../../editor_frame_service_context';
import { ESQLEditor, type ESQLEditorProps } from './esql_editor';
import { getGridAttrs, getSuggestions } from '../../../app_plugin/shared/edit_on_the_fly/helpers';
import { addColumnsToCache } from '../../../datasources/text_based/fieldlist_cache';

// Capture the submit callback that `ESQLEditor` wires into the language
// editor so the test can drive query submissions directly.
let capturedOnSubmit:
  | ((q: AggregateQuery, abortController?: AbortController) => Promise<void>)
  | undefined;
// Capture the query the editor currently displays, to assert seeding/reset behavior.
let capturedQuery: AggregateQuery | undefined;
let capturedShowNoTimeFieldWarning: boolean | undefined;
let capturedOnQueryChange: ((q: AggregateQuery) => void) | undefined;
const mockDataView = {} as DataView;

jest.mock('@kbn/esql/public', () => ({
  ESQLLangEditor: (props: {
    query: AggregateQuery;
    onTextLangQuerySubmit: (q: AggregateQuery, a?: AbortController) => Promise<void>;
    onTextLangQueryChange: (q: AggregateQuery) => void;
    showNoTimeFieldWarning?: boolean;
  }) => {
    capturedOnSubmit = props.onTextLangQuerySubmit;
    capturedOnQueryChange = props.onTextLangQueryChange;
    capturedShowNoTimeFieldWarning = props.showNoTimeFieldWarning;
    capturedQuery = props.query;
    return null;
  },
  useESQLQueryStats: jest.fn().mockReturnValue(undefined),
}));

jest.mock('../../../app_plugin/shared/edit_on_the_fly/helpers', () => ({
  getSuggestions: jest.fn().mockResolvedValue(undefined),
  getGridAttrs: jest.fn().mockResolvedValue({ columns: [], rows: [] }),
}));

jest.mock('../../../datasources/text_based/fieldlist_cache', () => ({
  addColumnsToCache: jest.fn(),
}));

// The initialization hook triggers an initial `runQuery` against real
// services; irrelevant for these tests, which submit queries explicitly.
// It only reports that the initial load finished, unless a test holds that back.
let mockInitializeOnMount = true;
let mockSetIsInitialized: ((isInitialized: boolean) => void) | undefined;
jest.mock('./use_initialize_chart', () => ({
  useInitializeChart: ({ setIsInitialized }: { setIsInitialized: (flag: boolean) => void }) => {
    mockSetIsInitialized = setIsInitialized;
    const { useEffect } = jest.requireActual('react');
    useEffect(() => {
      if (mockInitializeOnMount) {
        setIsInitialized(true);
      }
    }, [setIsInitialized]);
  },
}));

jest.mock('../../../app_plugin/shared/edit_on_the_fly/use_esql_variables', () => ({
  useESQLVariables: jest.fn().mockReturnValue({
    onSaveControl: jest.fn(),
    onCancelControl: jest.fn(),
  }),
}));

jest.mock('@kbn/presentation-publishing', () => ({
  ...jest.requireActual('@kbn/presentation-publishing'),
  useFetchContext: jest.fn().mockReturnValue({ esqlVariables: [], isApproximate: false }),
}));

const getSuggestionsMock = getSuggestions as jest.MockedFunction<typeof getSuggestions>;
const getGridAttrsMock = getGridAttrs as jest.MockedFunction<typeof getGridAttrs>;
const addColumnsToCacheMock = addColumnsToCache as jest.MockedFunction<typeof addColumnsToCache>;
const useFetchContextMock = useFetchContext as jest.MockedFunction<typeof useFetchContext>;
const createMockFetchContext = (
  overrides: Partial<ReturnType<typeof useFetchContext>> = {}
): ReturnType<typeof useFetchContext> => ({
  isReload: false,
  filters: undefined,
  query: undefined,
  searchSessionId: undefined,
  timeRange: undefined,
  timeslice: undefined,
  esqlVariables: [],
  projectRouting: undefined,
  isApproximate: false,
  ...overrides,
});

describe('ESQLEditor', () => {
  const coreStart = coreMock.createStart();

  const attributes = {
    title: '',
    visualizationType: 'lnsXY',
    references: [],
    state: {
      query: { esql: 'FROM index1' },
      filters: [],
      datasourceStates: { textBased: { layers: {} } },
      visualization: {},
      adHocDataViews: {},
    },
  } as unknown as TypedLensSerializedState['attributes'];

  const makeProps = (extraProps: Partial<ESQLEditorProps> = {}) => {
    return {
      data: mockDataPlugin(),
      http: coreStart.http,
      uiSettings: coreStart.uiSettings,
      attributes,
      framePublicAPI: { dataViews: { indexPatterns: {} } },
      isTextBasedLanguage: true,
      lensAdapters: undefined,
      parentApi: undefined,
      panelId: undefined,
      layerId: 'layer1',
      closeFlyout: jest.fn(),
      editorContainer: undefined,
      dataLoading$: undefined,
      setCurrentAttributes: jest.fn(),
      updateSuggestion: jest.fn(),
      onTextBasedQueryStateChange: jest.fn(),
      ...extraProps,
    } as unknown as ESQLEditorProps;
  };

  const buildEditor = (props: ESQLEditorProps) => (
    <EditorFrameServiceProvider
      visualizationMap={mockVisualizationMap()}
      datasourceMap={mockDatasourceMap()}
    >
      <ESQLEditor {...props} />
    </EditorFrameServiceProvider>
  );

  const renderEditor = (extraProps: Partial<ESQLEditorProps> = {}) => {
    const result = renderWithReduxStore(buildEditor(makeProps(extraProps)));
    return {
      ...result,
      rerenderEditor: (nextExtraProps: Partial<ESQLEditorProps> = {}) =>
        result.rerender(buildEditor(makeProps(nextExtraProps))),
    };
  };

  beforeEach(() => {
    mockInitializeOnMount = true;
    capturedOnSubmit = undefined;
    capturedQuery = undefined;
    capturedShowNoTimeFieldWarning = undefined;
    capturedOnQueryChange = undefined;
    getSuggestionsMock.mockClear();
    getSuggestionsMock.mockResolvedValue(undefined);
    getGridAttrsMock.mockClear();
    getGridAttrsMock.mockResolvedValue({
      columns: [],
      rows: [],
      dataView: mockDataView,
    } as unknown as Awaited<ReturnType<typeof getGridAttrs>>);
    addColumnsToCacheMock.mockClear();
    useFetchContextMock.mockReturnValue(createMockFetchContext());
  });

  describe('a plain query submitted after a timed one of the same source', () => {
    // The data view of the timed query, persisted with the chart: it is what the editor found by
    // the title of the source and reused, along with its time field
    const persistedTimedSpec = {
      id: 'persisted-timed-dataset',
      title: 'adhoc-stale-spec-*',
      type: 'esql',
      timeFieldName: 'order_date',
    };
    const timedQuery = {
      esql: 'FROM adhoc-stale-spec-* | WHERE order_date >= ?_tstart AND order_date <= ?_tend',
    };
    const timedLayerAttributes = {
      ...attributes,
      state: {
        ...attributes.state,
        adHocDataViews: { [persistedTimedSpec.id]: persistedTimedSpec },
        datasourceStates: {
          textBased: {
            layers: {
              layer1: {
                index: persistedTimedSpec.id,
                query: timedQuery,
                columns: [],
                timeField: 'order_date',
              },
            },
          },
        },
      },
    } as unknown as TypedLensSerializedState['attributes'];

    it('gives the layer the time field of a timed query, and none for the plain one after it', async () => {
      // The real helper, with only the services it calls faked
      getGridAttrsMock.mockImplementation(
        jest.requireActual('../../../app_plugin/shared/edit_on_the_fly/helpers').getGridAttrs
      );
      const data = mockDataPlugin();
      Object.assign(data.search, {
        esql: jest.fn().mockResolvedValue({ rawResponse: { columns: [], values: [] } }),
      });
      Object.assign(data, {
        dataViews: { create: jest.fn(async (spec) => ({ ...spec, toSpec: () => spec })) },
      });
      // Only the query that uses the time range has a time field
      (coreStart.http.post as jest.Mock).mockImplementation(
        async (_route: string, options?: { body?: string }) =>
          JSON.parse(options?.body ?? '{}').query?.includes('?_tstart')
            ? { timeField: 'order_date' }
            : {}
      );
      const onLayerQuerySubmit = jest.fn().mockResolvedValue(undefined);
      renderEditor({ attributes: timedLayerAttributes, data, onLayerQuerySubmit });
      await waitFor(() => expect(capturedOnSubmit).toBeDefined());
      const specOfSubmission = (position: number) => {
        // What the layer records for its dataset and time field
        const [, , submittedDataView] = onLayerQuerySubmit.mock.calls[position];
        return submittedDataView.toSpec();
      };

      // The timed query first: it has to resolve `order_date`, or the plain query below clearing it
      // would prove nothing (a time field that is never resolved is never there to clear).
      // Not the query the layer already has: the editor does not run an unchanged one again.
      await act(() =>
        capturedOnSubmit!({ esql: `${timedQuery.esql} | LIMIT 10` }, new AbortController())
      );
      expect(onLayerQuerySubmit).toHaveBeenCalledTimes(1);
      const timed = specOfSubmission(0);
      expect(timed.timeFieldName).toBe('order_date');

      await act(() =>
        capturedOnSubmit!({ esql: 'FROM adhoc-stale-spec-*' }, new AbortController())
      );
      expect(onLayerQuerySubmit).toHaveBeenCalledTimes(2);
      const plain = specOfSubmission(1);
      expect(plain.timeFieldName).toBeUndefined();
      // Another dataset: the id is made of the source and its time field
      expect(plain.id).not.toBe(timed.id);
    });
  });

  describe('project routing', () => {
    const routing = '_alias:project-a';
    const renderWithRouting = (extraProps: Partial<ESQLEditorProps>) =>
      renderWithReduxStore(buildEditor(makeProps(extraProps)), undefined, {
        preloadedState: { projectRouting: routing },
      });

    it('resolves the time field of the layer query with the project routing of the Lens state', async () => {
      renderWithRouting({ onLayerQuerySubmit: jest.fn().mockResolvedValue(undefined) });
      await waitFor(() => expect(capturedOnSubmit).toBeDefined());

      await act(() =>
        capturedOnSubmit!({ esql: 'FROM index1 | STATS maxB = MAX(bytes)' }, new AbortController())
      );

      const [lastCall] = getGridAttrsMock.mock.calls.slice(-1);
      expect(lastCall[8]).toBe(routing);
    });

    it('resolves the time field of the single-layer query with the project routing of the Lens state', async () => {
      renderWithRouting({});
      await waitFor(() => expect(capturedOnSubmit).toBeDefined());

      await act(() =>
        capturedOnSubmit!({ esql: 'FROM index1 | STATS maxB = MAX(bytes)' }, new AbortController())
      );

      const [lastCall] = getSuggestionsMock.mock.calls.slice(-1);
      expect(lastCall[13]).toBe(routing);
    });
  });

  it('runs the same query again after the previous run was aborted', async () => {
    renderEditor();
    await waitFor(() => expect(capturedOnSubmit).toBeDefined());

    const query = { esql: 'FROM index1 | STATS maxB = MAX(bytes)' };

    // First submission: the run gets cancelled mid-flight (the editor's
    // Search/Cancel button aborts the signal while getSuggestions is pending).
    const abortedController = new AbortController();
    getSuggestionsMock.mockImplementationOnce(async () => {
      abortedController.abort();
      return undefined;
    });
    await act(() => capturedOnSubmit!(query, abortedController));
    expect(getSuggestionsMock).toHaveBeenCalledTimes(1);

    // Second submission of the *same* text must run again: an aborted run
    // produced no result, so it must not count as "already submitted".
    await act(() => capturedOnSubmit!(query, new AbortController()));
    expect(getSuggestionsMock).toHaveBeenCalledTimes(2);
  });

  it('does not re-run the same query after a successful run', async () => {
    renderEditor();
    await waitFor(() => expect(capturedOnSubmit).toBeDefined());

    const query = { esql: 'FROM index1 | STATS maxB = MAX(bytes)' };

    await act(() => capturedOnSubmit!(query, new AbortController()));
    expect(getSuggestionsMock).toHaveBeenCalledTimes(1);

    // Same text again: deduplicated, no new run.
    await act(() => capturedOnSubmit!(query, new AbortController()));
    expect(getSuggestionsMock).toHaveBeenCalledTimes(1);
  });

  describe('no time field warning', () => {
    const layerAttributes = {
      ...attributes,
      state: {
        ...attributes.state,
        datasourceStates: {
          textBased: {
            layers: {
              layer1: { index: 'esql-id', query: { esql: 'FROM index1' }, columns: [] },
            },
          },
        },
      },
    } as unknown as TypedLensSerializedState['attributes'];

    // The editor reads the layer from the store, as in the flyout
    const renderWithDataView = (
      dataView?: { title: string; timeFieldName?: string },
      extraProps: Partial<ESQLEditorProps> = {}
    ) =>
      renderWithReduxStore(
        buildEditor(
          makeProps({
            ...extraProps,
            attributes: layerAttributes,
            framePublicAPI: {
              dataViews: { indexPatterns: dataView ? { 'esql-id': dataView } : {} },
            } as unknown as ESQLEditorProps['framePublicAPI'],
          })
        ),
        undefined,
        {
          preloadedState: {
            datasourceStates: {
              ...mockDatasourceStates(),
              textBased: {
                isLoading: false,
                state: {
                  layers: {
                    layer1: { index: 'esql-id', query: { esql: 'FROM index1' }, columns: [] },
                  },
                },
              },
            },
          },
        }
      );

    it('is shown when the data view of the layer has a source and no time field', async () => {
      renderWithDataView({ title: 'index1' });

      await waitFor(() => expect(capturedShowNoTimeFieldWarning).toBe(true));
    });

    it('is not shown when the data view has a time field', async () => {
      renderWithDataView({ title: 'index1', timeFieldName: '@timestamp' });

      await waitFor(() => expect(capturedOnSubmit).toBeDefined());
      expect(capturedShowNoTimeFieldWarning).toBe(false);
    });

    it('is not shown when the query has no source, e.g. ROW', async () => {
      renderWithDataView({ title: '' });

      await waitFor(() => expect(capturedOnSubmit).toBeDefined());
      expect(capturedShowNoTimeFieldWarning).toBe(false);
    });

    it('is not shown while the data view of the layer is not loaded', async () => {
      renderWithDataView(undefined);

      await waitFor(() => expect(capturedOnSubmit).toBeDefined());
      expect(capturedShowNoTimeFieldWarning).toBe(false);
    });

    it('is not shown with the frame data view of the layer when a submitted query did not update the layer', async () => {
      renderWithDataView({ title: 'index1' });
      await waitFor(() => expect(capturedShowNoTimeFieldWarning).toBe(true));

      // No chart suggestion: the query is submitted but the layer keeps its previous query
      const timedQuery = { esql: 'FROM index1 | WHERE @timestamp >= ?_tstart' };
      act(() => capturedOnQueryChange!(timedQuery));
      await act(() => capturedOnSubmit!(timedQuery, new AbortController()));

      await waitFor(() => expect(capturedShowNoTimeFieldWarning).toBe(false));
    });

    describe('after a successful run of the layer query', () => {
      const submitNewSource = async (dataView: { title: string; timeFieldName?: string }) => {
        getGridAttrsMock.mockResolvedValue({
          columns: [],
          rows: [],
          dataView,
        } as unknown as Awaited<ReturnType<typeof getGridAttrs>>);
        // The new dataset is not added to the frame data views
        const result = renderWithDataView(undefined, {
          onLayerQuerySubmit: jest.fn().mockResolvedValue(undefined),
        });
        await waitFor(() => expect(capturedOnSubmit).toBeDefined());
        expect(capturedShowNoTimeFieldWarning).toBe(false);

        const newQuery = { esql: 'FROM new-source' };
        act(() => capturedOnQueryChange!(newQuery));
        await act(() => capturedOnSubmit!(newQuery, new AbortController()));
        return result;
      };

      it('is shown using the data view returned by the run, which the frame does not have', async () => {
        await submitNewSource({ title: 'new-source' });

        await waitFor(() => expect(capturedShowNoTimeFieldWarning).toBe(true));
      });

      it('is not shown with the data view of another query, after switching to the single-layer path', async () => {
        const { rerender } = await submitNewSource({ title: 'new-source' });
        await waitFor(() => expect(capturedShowNoTimeFieldWarning).toBe(true));

        // A layer is removed: the editor submits queries without the layer-scoped handler
        rerender(
          buildEditor(
            makeProps({
              attributes: layerAttributes,
              framePublicAPI: {
                dataViews: { indexPatterns: {} },
              } as unknown as ESQLEditorProps['framePublicAPI'],
            })
          )
        );
        const otherQuery = { esql: 'FROM other-source' };
        act(() => capturedOnQueryChange!(otherQuery));
        await act(() => capturedOnSubmit!(otherQuery, new AbortController()));

        await waitFor(() => expect(capturedShowNoTimeFieldWarning).toBe(false));
      });

      it('is not shown when the data view returned by the run has a time field', async () => {
        await submitNewSource({ title: 'new-source', timeFieldName: '@timestamp' });

        await waitFor(() => expect(capturedOnSubmit).toBeDefined());
        expect(capturedShowNoTimeFieldWarning).toBe(false);
      });
    });

    it('is not shown while the query is edited, as the data view is the one of the last run', async () => {
      renderWithDataView({ title: 'index1' });
      await waitFor(() => expect(capturedShowNoTimeFieldWarning).toBe(true));

      act(() => capturedOnQueryChange!({ esql: 'FROM index1 | LIMIT 10' }));

      await waitFor(() => expect(capturedShowNoTimeFieldWarning).toBe(false));
    });
  });

  describe('layer-scoped query submission', () => {
    const query = { esql: 'FROM index1 | STATS maxB = MAX(bytes)' };

    it('commits grid columns to the cache only after the layer accepts the query', async () => {
      const onLayerQuerySubmit = jest.fn().mockResolvedValue(undefined);
      renderEditor({ onLayerQuerySubmit });
      await waitFor(() => expect(capturedOnSubmit).toBeDefined());

      await act(() => capturedOnSubmit!(query, new AbortController()));

      expect(onLayerQuerySubmit).toHaveBeenCalledTimes(1);
      // Ignore the initial-grid-load cache call for the last submitted query;
      // only the submitted query's cache commit must follow layer acceptance.
      const submitCacheCallIndex = addColumnsToCacheMock.mock.calls.findIndex(
        ([cachedQuery]) => cachedQuery === query
      );
      expect(submitCacheCallIndex).toBeGreaterThanOrEqual(0);
      expect(onLayerQuerySubmit.mock.invocationCallOrder[0]).toBeLessThan(
        addColumnsToCacheMock.mock.invocationCallOrder[submitCacheCallIndex]
      );
    });

    it('maps identifier variables before submitting layer columns', async () => {
      const variableQuery = { esql: 'FROM index1 | STATS count = COUNT(*) BY ??field' };
      const columns = [
        { id: 'bytes', name: 'bytes', meta: { type: 'number' as const } },
        { id: 'count', name: 'count', meta: { type: 'number' as const } },
      ];
      getGridAttrsMock.mockResolvedValue({
        columns,
        rows: [],
        dataView: mockDataView,
      } as unknown as Awaited<ReturnType<typeof getGridAttrs>>);
      useFetchContextMock.mockReturnValue(
        createMockFetchContext({
          esqlVariables: [{ key: 'field', value: 'bytes', type: ESQLVariableType.FIELDS }],
        })
      );
      const onLayerQuerySubmit = jest.fn().mockResolvedValue(undefined);

      renderEditor({ onLayerQuerySubmit });
      await waitFor(() => expect(capturedOnSubmit).toBeDefined());
      await act(() => capturedOnSubmit!(variableQuery, new AbortController()));

      expect(onLayerQuerySubmit).toHaveBeenCalledWith(
        variableQuery,
        [{ ...columns[0], variable: 'field' }, columns[1]],
        mockDataView,
        expect.any(AbortController)
      );
    });

    it('does not repeatedly refresh when ES|QL variables are unavailable', async () => {
      useFetchContextMock.mockReturnValue(createMockFetchContext({ esqlVariables: undefined }));
      const onLayerQuerySubmit = jest.fn().mockResolvedValue(undefined);

      renderEditor({ onLayerQuerySubmit });
      await waitFor(() => expect(getGridAttrsMock).toHaveBeenCalledTimes(1));
      await act(async () => {
        await new Promise((resolve) => setTimeout(resolve, 50));
      });

      expect(getGridAttrsMock).toHaveBeenCalledTimes(1);
    });

    it('refreshes the layer-scoped results grid when ES|QL variables change', async () => {
      const onLayerQuerySubmit = jest.fn().mockResolvedValue(undefined);
      const editor = renderEditor({ onLayerQuerySubmit });
      await waitFor(() => expect(getGridAttrsMock).toHaveBeenCalledTimes(1));

      const updatedVariables = [{ key: 'field', value: 'memory', type: ESQLVariableType.FIELDS }];
      useFetchContextMock.mockReturnValue(
        createMockFetchContext({ esqlVariables: updatedVariables })
      );
      editor.rerenderEditor({ onLayerQuerySubmit });

      await waitFor(() => expect(getGridAttrsMock).toHaveBeenCalledTimes(2));
      expect(getGridAttrsMock).toHaveBeenLastCalledWith(
        expect.anything(),
        expect.anything(),
        expect.anything(),
        expect.anything(),
        expect.any(AbortController),
        updatedVariables,
        false,
        false,
        undefined
      );
      expect(onLayerQuerySubmit).not.toHaveBeenCalled();
    });

    it('waits for the initial load before refreshing the results grid', async () => {
      mockInitializeOnMount = false;
      const editor = renderEditor();
      await waitFor(() => expect(capturedOnSubmit).toBeDefined());
      await act(() => capturedOnSubmit!(query, new AbortController()));
      getSuggestionsMock.mockClear();

      const variables = [{ key: 'field', value: 'memory', type: ESQLVariableType.FIELDS }];
      useFetchContextMock.mockReturnValue(createMockFetchContext({ esqlVariables: variables }));
      editor.rerenderEditor({});
      expect(getSuggestionsMock).not.toHaveBeenCalled();

      act(() => mockSetIsInitialized!(true));
      const otherVariables = [{ key: 'field', value: 'cpu', type: ESQLVariableType.FIELDS }];
      useFetchContextMock.mockReturnValue(
        createMockFetchContext({ esqlVariables: otherVariables })
      );
      editor.rerenderEditor({});

      await waitFor(() => expect(getSuggestionsMock).toHaveBeenCalledTimes(1));
    });

    it('does not cache columns or mark the query submitted when the layer rejects it', async () => {
      const onLayerQuerySubmit = jest.fn().mockRejectedValue(new Error('incompatible dimensions'));
      renderEditor({ onLayerQuerySubmit });
      await waitFor(() => expect(capturedOnSubmit).toBeDefined());

      await act(() => capturedOnSubmit!(query, new AbortController()));

      // The initial grid load may cache the previously submitted query, but the
      // rejected query itself must not be cached.
      expect(addColumnsToCacheMock.mock.calls.some(([cachedQuery]) => cachedQuery === query)).toBe(
        false
      );

      // The rejected query must not count as submitted: the same text runs again.
      await act(() => capturedOnSubmit!(query, new AbortController()));
      expect(onLayerQuerySubmit).toHaveBeenCalledTimes(2);
    });
  });

  describe('global/per-layer query seam', () => {
    it('seeds the global (single-layer) path from the authoritative layer query, not the slot', async () => {
      // legacy dual-written document: stale aggregate slot copy + authoritative layer query
      const layerQuery = { esql: 'FROM index1 | STATS COUNT(*)' };
      const dualWrittenAttributes = {
        ...attributes,
        state: {
          ...attributes.state,
          query: { esql: 'FROM stale_slot' },
          datasourceStates: {
            textBased: { layers: { layer1: { query: layerQuery, columns: [] } } },
          },
        },
      } as unknown as TypedLensSerializedState['attributes'];

      renderEditor({ attributes: dualWrittenAttributes });
      await waitFor(() => expect(capturedQuery).toBeDefined());

      // both paths read the same source of truth: the layer query
      expect(capturedQuery).toEqual(layerQuery);
    });

    it('resets the editor to the layer query when switching to the per-layer path', async () => {
      const editor = renderEditor();
      await waitFor(() => expect(capturedQuery).toBeDefined());
      expect(capturedQuery).toEqual({ esql: 'FROM index1' });

      // a second layer is added: the layer-scoped path activates with a layer query
      const layerQuery = { esql: 'FROM index1 | STATS MAX(bytes)' };
      await act(async () => editor.rerenderEditor({ layerQuery, onLayerQuerySubmit: jest.fn() }));

      expect(capturedQuery).toEqual(layerQuery);
    });
  });

  describe('query results header', () => {
    const loadingLabel = 'Loading ES|QL query results';
    const gridAttrs = { columns: [], rows: [[1], [2]], dataView: mockDataView };
    type GridAttrs = Awaited<ReturnType<typeof getGridAttrs>>;

    it('is rendered from the first paint, with a spinner until the results load', async () => {
      let resolveGridAttrs!: (attrs: GridAttrs) => void;
      getGridAttrsMock.mockReturnValueOnce(
        new Promise<GridAttrs>((resolve) => {
          resolveGridAttrs = resolve;
        })
      );
      renderEditor({ onLayerQuerySubmit: jest.fn() });

      expect(screen.getByTestId('ESQLQueryResults')).toBeInTheDocument();
      expect(screen.getByLabelText(loadingLabel)).toBeInTheDocument();

      await act(async () => resolveGridAttrs(gridAttrs as unknown as GridAttrs));

      expect(screen.queryByLabelText(loadingLabel)).not.toBeInTheDocument();
      expect(screen.getByTestId('ESQLQueryResultsBadge')).toHaveTextContent('2');
    });

    it('stays, with a failed badge instead of a count, when the results fail to load', async () => {
      getGridAttrsMock.mockRejectedValueOnce(new Error('preview failed'));
      renderEditor({ onLayerQuerySubmit: jest.fn() });

      await waitFor(() => expect(screen.queryByLabelText(loadingLabel)).not.toBeInTheDocument());
      expect(screen.getByTestId('ESQLQueryResults')).toBeInTheDocument();
      expect(screen.getByTestId('ESQLQueryResultsError')).toBeInTheDocument();
    });

    it('flags the results as failed when the refresh of the single-layer path fails', async () => {
      const editor = renderEditor();
      await waitFor(() => expect(capturedOnSubmit).toBeDefined());
      await act(() => capturedOnSubmit!({ esql: 'FROM index1 | LIMIT 2' }, new AbortController()));
      expect(screen.queryByTestId('ESQLQueryResultsError')).not.toBeInTheDocument();

      getSuggestionsMock.mockImplementationOnce(async (...args: unknown[]) => {
        const [setPreviewErrors] = args.slice(6) as [(errors: Error[]) => void];
        setPreviewErrors([new Error('refresh failed')]);
        return undefined;
      });
      useFetchContextMock.mockReturnValue(
        createMockFetchContext({
          esqlVariables: [{ key: 'field', value: 'cpu', type: ESQLVariableType.FIELDS }],
        })
      );
      editor.rerenderEditor({});

      await waitFor(() => expect(screen.getByTestId('ESQLQueryResultsError')).toBeInTheDocument());
    });

    it('keeps the failed state when the editor is edited after a failed run', async () => {
      getGridAttrsMock.mockResolvedValueOnce(gridAttrs as unknown as GridAttrs);
      const onLayerQuerySubmit = jest.fn().mockRejectedValueOnce(new Error('rejected'));
      renderEditor({ onLayerQuerySubmit });
      await waitFor(() =>
        expect(screen.getByTestId('ESQLQueryResultsBadge')).toHaveTextContent('2')
      );
      await waitFor(() => expect(capturedOnSubmit).toBeDefined());

      getGridAttrsMock.mockResolvedValueOnce(gridAttrs as unknown as GridAttrs);
      await act(() => capturedOnSubmit!({ esql: 'FROM index1 | LIMIT 1' }, new AbortController()));
      expect(screen.getByTestId('ESQLQueryResultsError')).toBeInTheDocument();

      act(() => capturedOnQueryChange!({ esql: 'FROM index1 | LIMIT 5' }));

      expect(screen.getByTestId('ESQLQueryResultsError')).toBeInTheDocument();
      expect(screen.getByTestId('ESQLQueryResultsBadge')).not.toHaveTextContent('2');
    });

    it('flags the results as failed, and recovers, when a refresh fails', async () => {
      getGridAttrsMock.mockResolvedValueOnce(gridAttrs as unknown as GridAttrs);
      const onLayerQuerySubmit = jest.fn().mockResolvedValue(undefined);
      const editor = renderEditor({ onLayerQuerySubmit });
      await waitFor(() =>
        expect(screen.getByTestId('ESQLQueryResultsBadge')).toHaveTextContent('2')
      );

      getGridAttrsMock.mockRejectedValueOnce(new Error('refresh failed'));
      useFetchContextMock.mockReturnValue(
        createMockFetchContext({
          esqlVariables: [{ key: 'field', value: 'memory', type: ESQLVariableType.FIELDS }],
        })
      );
      editor.rerenderEditor({ onLayerQuerySubmit });
      await waitFor(() => expect(screen.getByTestId('ESQLQueryResultsError')).toBeInTheDocument());

      getGridAttrsMock.mockResolvedValueOnce({
        ...gridAttrs,
        rows: [[1], [2], [3]],
      } as unknown as GridAttrs);
      useFetchContextMock.mockReturnValue(
        createMockFetchContext({
          esqlVariables: [{ key: 'field', value: 'cpu', type: ESQLVariableType.FIELDS }],
        })
      );
      editor.rerenderEditor({ onLayerQuerySubmit });

      await waitFor(() =>
        expect(screen.getByTestId('ESQLQueryResultsBadge')).toHaveTextContent('3')
      );
      expect(screen.queryByTestId('ESQLQueryResultsError')).not.toBeInTheDocument();
    });

    it('stops the spinner once the results are delivered, before the submit finishes', async () => {
      renderEditor();
      await waitFor(() => expect(capturedOnSubmit).toBeDefined());

      let finishSubmit!: () => void;
      getSuggestionsMock.mockImplementationOnce(async (...args: unknown[]) => {
        const [setGridAttrs] = args.slice(8) as [(attrs: unknown) => void];
        setGridAttrs(gridAttrs);
        await new Promise<void>((resolve) => {
          finishSubmit = resolve;
        });
        return undefined;
      });
      let submission!: Promise<void>;
      act(() => {
        submission = capturedOnSubmit!({ esql: 'FROM index1 | LIMIT 3' }, new AbortController());
      });

      await waitFor(() => expect(screen.queryByLabelText(loadingLabel)).not.toBeInTheDocument());
      expect(screen.getByTestId('ESQLQueryResultsBadge')).toHaveTextContent('2');

      await act(async () => {
        finishSubmit();
        await submission;
      });
    });

    it('does not show the rows of an older query once a newer one failed and is rerun', async () => {
      getGridAttrsMock.mockResolvedValueOnce(gridAttrs as unknown as GridAttrs);
      const onLayerQuerySubmit = jest
        .fn()
        .mockRejectedValueOnce(new Error('rejected'))
        .mockReturnValue(new Promise(() => {}));
      renderEditor({ onLayerQuerySubmit });
      await waitFor(() =>
        expect(screen.getByTestId('ESQLQueryResultsBadge')).toHaveTextContent('2')
      );
      await waitFor(() => expect(capturedOnSubmit).toBeDefined());

      getGridAttrsMock.mockResolvedValueOnce(gridAttrs as unknown as GridAttrs);
      await act(() => capturedOnSubmit!({ esql: 'FROM index1 | LIMIT 1' }, new AbortController()));
      expect(screen.getByTestId('ESQLQueryResultsError')).toBeInTheDocument();

      getGridAttrsMock.mockResolvedValueOnce(gridAttrs as unknown as GridAttrs);
      act(() => {
        capturedOnSubmit!({ esql: 'FROM index1 | LIMIT 2' }, new AbortController());
      });
      await userEvent.click(screen.getByRole('button', { name: /ES\|QL Query Results/ }));

      expect(screen.getByTestId('ESQLQueryResultsLoading')).toBeInTheDocument();
    });

    it('shows the spinner again while a submitted query is running', async () => {
      renderEditor();
      await waitFor(() => expect(capturedOnSubmit).toBeDefined());
      await act(() => capturedOnSubmit!({ esql: 'FROM index1 | LIMIT 1' }, new AbortController()));
      expect(screen.queryByLabelText(loadingLabel)).not.toBeInTheDocument();

      let resolveSuggestions!: () => void;
      getSuggestionsMock.mockReturnValueOnce(
        new Promise((resolve) => {
          resolveSuggestions = () => resolve(undefined);
        })
      );
      let submission!: Promise<void>;
      act(() => {
        submission = capturedOnSubmit!({ esql: 'FROM index1 | LIMIT 2' }, new AbortController());
      });
      expect(screen.getByLabelText(loadingLabel)).toBeInTheDocument();

      await act(async () => {
        resolveSuggestions();
        await submission;
      });
      expect(screen.queryByLabelText(loadingLabel)).not.toBeInTheDocument();
    });
  });
});
