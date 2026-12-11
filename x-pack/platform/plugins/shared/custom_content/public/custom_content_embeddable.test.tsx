/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { BehaviorSubject, Subject } from 'rxjs';
import { ESQLVariableType, type ESQLControlVariable } from '@kbn/esql-types';
import { RequestAdapter, apiHasInspectorAdapters } from '@kbn/inspector-plugin/public';
import { render, screen, act, waitFor } from '@testing-library/react';
import { EsqlSource } from '@kbn/data-source';
import type { FilterableSource } from '@kbn/data-source';
import { ChatEventType, TimelineEventType } from '@kbn/agent-builder-common';
import { customContentEmbeddableFactory } from './custom_content_embeddable';
import type { CustomContentApi } from './custom_content_embeddable';
import type { CustomContentEmbeddableState } from '../server';
import { CUSTOM_CONTENT_UPDATED_UI_EVENT } from '../common/ui_events';
import { apiIsPresentationContainer } from '@kbn/presentation-publishing';
import type { openLazyFlyout } from '@kbn/presentation-util';
import type { EditCustomContentFlyoutProps } from './components/edit_custom_content_flyout';

jest.mock('@kbn/presentation-publishing', () => {
  const actual = jest.requireActual('@kbn/presentation-publishing');
  return { ...actual, apiIsPresentationContainer: jest.fn(() => false) };
});

const mockApiIsPresentationContainer = apiIsPresentationContainer as jest.MockedFunction<
  typeof apiIsPresentationContainer
>;

let capturedComponentProps:
  | {
      esqlQueries?: readonly string[];
      esqlVariables?: ESQLControlVariable[];
      isFetchContextReady?: boolean;
      isAiAvailable?: boolean;
      generationVersion?: number;
      searchSessionId?: string;
      services?: { getNow?: () => Date };
      isGenerating?: boolean;
      requestAdapter?: unknown;
      onGenerateWithChat?: () => void;
      onLoadingChange?: (isLoading: boolean) => void;
      interactionActions?: readonly string[];
      onInteraction?: (interaction: {
        action: 'filter';
        field: string;
        value: string;
        negate: boolean;
      }) => void;
    }
  | undefined;

const mockExecuteTriggerActions = jest.fn();

jest.mock('@kbn/custom-content-renderer', () => ({
  CustomContentComponent: (props: {
    esqlQueries: readonly string[];
    savedTemplate: string | undefined;
    generationVersion: number;
    timeRange: { from: string; to: string } | undefined;
    isGenerating?: boolean;
    isInteractive?: boolean;
    requestAdapter?: unknown;
    onLoadingChange: (isLoading: boolean) => void;
    onGenerateWithChat?: () => void;
  }) => {
    capturedComponentProps = props;
    return (
      <div
        data-test-subj="mockCustomContentComponent"
        data-esql-query={props.esqlQueries[0] ?? ''}
        data-saved-template={props.savedTemplate ?? ''}
        data-generation-version={props.generationVersion}
        data-time-range={props.timeRange ? `${props.timeRange.from}/${props.timeRange.to}` : ''}
        data-is-generating={String(Boolean(props.isGenerating))}
        data-is-interactive={String(props.isInteractive)}
      />
    );
  },
}));

let capturedFlyoutProps:
  | {
      onSave: (esqlQueries: string[], template: string | undefined) => void;
      onClose: () => void;
      onGenerateWithChat?: (template: string, esqlQueries: string[]) => void;
      esqlQueries?: readonly string[];
    }
  | undefined;

jest.mock('./components/edit_custom_content_flyout', () => ({
  EditCustomContentFlyout: (props: EditCustomContentFlyoutProps) => {
    capturedFlyoutProps = props;
    return <div data-test-subj="mockEditCustomContentFlyout" />;
  },
}));

type LoadContentFn = (args: {
  closeFlyout: () => void;
  ariaLabelledBy: string;
}) => Promise<React.JSX.Element | null | void>;

let capturedOpenLazyFlyoutArgs:
  | { loadContent: LoadContentFn; flyoutProps?: { focusedPanelId?: string } }
  | undefined;
let mockFlyoutClose: () => void = () => {};
let mockFlyoutOnClose: Promise<void> = Promise.resolve();

jest.mock('@kbn/presentation-util', () => ({
  openLazyFlyout: (args: Parameters<typeof openLazyFlyout>[0]) => {
    capturedOpenLazyFlyoutArgs = args;
    let resolve: () => void;
    mockFlyoutOnClose = new Promise<void>((r) => {
      resolve = r;
    });
    mockFlyoutClose = () => resolve();
    return { onClose: mockFlyoutOnClose, close: mockFlyoutClose };
  },
  tracksOverlays: (api: unknown) =>
    !!api &&
    typeof (api as Record<string, unknown>).clearOverlays === 'function' &&
    typeof (api as Record<string, unknown>).openOverlay === 'function',
}));

let mockAgentBuilder: unknown;

const mockTelemetry = {
  trackPanelAdded: jest.fn(),
  trackEditFlyoutOpened: jest.fn(),
  trackPanelSaved: jest.fn(),
  trackEditCancelled: jest.fn(),
  trackGenerateWithChatClicked: jest.fn(),
  trackAgentUpdateApplied: jest.fn(),
};

jest.mock('./telemetry', () => ({ getTelemetry: () => mockTelemetry }));

// Parsing a query can throw, e.g. a pathological one: the marker stands for such a query.
jest.mock('@kbn/esql-utils', () => {
  const actual = jest.requireActual('@kbn/esql-utils');
  return {
    ...actual,
    getSourceCommandQueryFromESQLQuery: (query: string) => {
      if (query.includes('unparseable')) throw new Error('cannot parse the query');
      return actual.getSourceCommandQueryFromESQLQuery(query);
    },
  };
});

const mockHttpPost = jest.fn();
const mockSessionStart = new Date('2026-03-01T09:00:00.000Z');

jest.mock('./services', () => ({
  getServices: () => ({
    agentBuilder: mockAgentBuilder,
    core: { http: { post: (...args: unknown[]) => mockHttpPost(...args) } },
    search: jest.fn(),
    uiActions: { executeTriggerActions: mockExecuteTriggerActions },
    filterManager: { getAppFilters: () => [] },
    nowProvider: { get: () => mockSessionStart },
  }),
}));

const baseState: CustomContentEmbeddableState = {
  esql_query: ['FROM logs | STATS count = COUNT(*)'],
  template: '<div>static html</div>',
};

const buildEmbeddable = async (
  initialState: CustomContentEmbeddableState,
  parentApi: Record<string, unknown> = {},
  apiExtras: Record<string, unknown> = {}
) => {
  const uuid = 'test-uuid';

  const embeddable = await customContentEmbeddableFactory.buildEmbeddable({
    initializeDrilldownsManager: jest.fn(),
    initialState,
    parentApi,
    finalizeApi: (api) =>
      ({ ...api, ...apiExtras, uuid, parentApi }) as unknown as CustomContentApi,
    uuid,
  });

  return { embeddable };
};

describe('customContentEmbeddableFactory', () => {
  afterEach(() => {
    jest.clearAllMocks();
    mockAgentBuilder = undefined;
    capturedComponentProps = undefined;
    capturedFlyoutProps = undefined;
    capturedOpenLazyFlyoutArgs = undefined;
    mockApiIsPresentationContainer.mockReturnValue(false);
  });

  const renderFlyoutContent = async () => {
    const content = await capturedOpenLazyFlyoutArgs!.loadContent({
      closeFlyout: mockFlyoutClose,
      ariaLabelledBy: 'test-aria',
    });
    if (content) act(() => render(content as React.ReactElement));
  };

  const closeFlyout = async () => {
    act(() => mockFlyoutClose());
    await act(async () => {
      await mockFlyoutOnClose;
    });
  };

  describe('serializeState', () => {
    it('round-trips esqlQuery and template from initial state', async () => {
      const { embeddable } = await buildEmbeddable(baseState);
      expect(embeddable.api.serializeState()).toEqual(baseState);
    });

    it('reflects updates applied via applySerializedState', async () => {
      const { embeddable } = await buildEmbeddable(baseState);
      const nextState: CustomContentEmbeddableState = {
        template: '<div>new</div>',
      };

      act(() => {
        embeddable.api.applySerializedState(nextState);
      });

      expect(embeddable.api.serializeState()).toEqual(nextState);
    });

    it('serializes template as undefined when not provided', async () => {
      const { embeddable } = await buildEmbeddable({ template: undefined });
      expect(embeddable.api.serializeState().template).toBeUndefined();
    });

    it('reflects esqlQuery update applied via applySerializedState', async () => {
      const { embeddable } = await buildEmbeddable(baseState);
      act(() => {
        embeddable.api.applySerializedState({
          ...baseState,
          esql_query: ['FROM metrics | STATS avg = AVG(value)'],
        });
      });
      expect(embeddable.api.serializeState().esql_query).toEqual([
        'FROM metrics | STATS avg = AVG(value)',
      ]);
    });
  });

  describe('a saved query that is empty', () => {
    const queriesOf = (embeddable: Awaited<ReturnType<typeof buildEmbeddable>>['embeddable']) => ({
      saved: embeddable.api.serializeState().esql_query,
      published: embeddable.api.esql$.getValue(),
      inspectable: Boolean(embeddable.api.getInspectorAdapters?.()),
    });

    it.each([[['']], [['', 'FROM b']]])(
      'is a panel with no query, as saved %j, so it renders static and publishes nothing',
      async (esql_query) => {
        const { embeddable } = await buildEmbeddable({ ...baseState, esql_query });

        expect(queriesOf(embeddable)).toEqual({
          saved: undefined,
          published: [],
          inspectable: false,
        });
      }
    );

    it('is dropped when saved state is applied later, with the queries that came after it', async () => {
      const { embeddable } = await buildEmbeddable({ ...baseState, esql_query: ['FROM a'] });

      act(() => embeddable.api.applySerializedState({ ...baseState, esql_query: ['', 'FROM b'] }));

      expect(queriesOf(embeddable)).toEqual({
        saved: undefined,
        published: [],
        inspectable: false,
      });
    });
  });

  describe('data sources', () => {
    // One source per index and time field, like the datasets of real queries (their id is made of
    // both): `FROM logs | …` reads the dataset of `logs`, and a query that uses `?_tstart` on
    // `sale_date` gives it that time field.
    const indexOf = (query: string) => query.replace(/^FROM (\S+).*$/, '$1');
    const timeFieldOf = (query: string) => (query.includes('?_tstart') ? 'sale_date' : undefined);
    const titles = (embeddable: { api: { dataSources$: { getValue: () => unknown } } }) =>
      ((embeddable.api.dataSources$.getValue() as FilterableSource[] | undefined) ?? []).map(
        ({ title }) => title
      );
    let mockForDataset: jest.SpyInstance;

    beforeEach(() => {
      mockForDataset = jest
        .spyOn(EsqlSource, 'forDataset')
        .mockImplementation(async ({ query }: { query: string }) => {
          if (query.startsWith('FROM broken')) throw new Error('cannot resolve');
          const timeFieldName = timeFieldOf(query);
          return {
            kind: 'esql',
            toFilterableSource: async () => ({
              kind: 'esql',
              id: [indexOf(query), timeFieldName].filter(Boolean).join('-'),
              title: indexOf(query),
              timeFieldName,
              fields: [],
              getFieldByName: () => undefined,
              isTimeBased: () => Boolean(timeFieldName),
            }),
          } as unknown as EsqlSource;
        });
    });

    afterEach(() => {
      mockForDataset.mockRestore();
    });

    // The dashboard uses these for the filter bar's field suggestions and to decide whether to
    // offer its time picker, and every query is fetched with the dashboard's time range.
    it('publishes a source for every query, not only the main one', async () => {
      const { embeddable } = await buildEmbeddable({
        ...baseState,
        esql_query: ['FROM logs | LIMIT 1', 'FROM metrics | LIMIT 1', 'FROM traces | LIMIT 1'],
      });

      await waitFor(() => expect(titles(embeddable)).toEqual(['logs', 'metrics', 'traces']));
    });

    it('publishes a source once when several queries read the same dataset', async () => {
      const { embeddable } = await buildEmbeddable({
        ...baseState,
        esql_query: ['FROM logs | STATS a = COUNT(*)', 'FROM logs | STATS b = COUNT(*) BY host'],
      });

      await waitFor(() => expect(titles(embeddable)).toEqual(['logs']));
    });

    // A time field is what makes the dashboard offer its time picker, so a source that has one
    // must not be dropped because another query on the same index has none.
    it('publishes both sources when queries on one index resolve different time fields', async () => {
      const { embeddable } = await buildEmbeddable({
        ...baseState,
        esql_query: [
          'FROM sales | STATS total = COUNT(*)',
          'FROM sales | WHERE sale_date >= ?_tstart | STATS total = COUNT(*)',
        ],
      });

      await waitFor(() => expect(titles(embeddable)).toEqual(['sales', 'sales']));
      const timeFields = (embeddable.api.dataSources$.getValue() as FilterableSource[]).map(
        ({ timeFieldName }) => timeFieldName
      );
      expect(timeFields).toEqual([undefined, 'sale_date']);
    });

    it('keeps the sources of the other queries when one cannot be resolved', async () => {
      const { embeddable } = await buildEmbeddable({
        ...baseState,
        esql_query: ['FROM broken | LIMIT 1', 'FROM metrics | LIMIT 1'],
      });

      await waitFor(() => expect(titles(embeddable)).toEqual(['metrics']));
    });

    // `ROW` and the like read no dataset, so there is no source to offer to the dashboard.
    it('publishes no source for a query that reads no dataset, and keeps the others', async () => {
      const { embeddable } = await buildEmbeddable({
        ...baseState,
        esql_query: ['ROW greeting = "hello"', 'FROM metrics | LIMIT 1'],
      });

      await waitFor(() => expect(titles(embeddable)).toEqual(['metrics']));
      expect(mockForDataset).toHaveBeenCalledTimes(1);
    });

    it('clears the published sources when a panel changes to a query that reads no dataset', async () => {
      const { embeddable } = await buildEmbeddable(baseState);
      await waitFor(() => expect(titles(embeddable)).toEqual(['logs']));

      act(() => {
        embeddable.api.applySerializedState({
          ...baseState,
          esql_query: ['ROW greeting = "hello"'],
        });
      });

      await waitFor(() => expect(embeddable.api.dataSources$.getValue()).toBeUndefined());
    });

    it('keeps the other sources, and keeps following the queries, when one cannot be parsed', async () => {
      const { embeddable } = await buildEmbeddable({
        ...baseState,
        esql_query: ['FROM unparseable | LIMIT 1', 'FROM metrics | LIMIT 1'],
      });
      await waitFor(() => expect(titles(embeddable)).toEqual(['metrics']));

      act(() => {
        embeddable.api.applySerializedState({
          ...baseState,
          esql_query: ['FROM traces | LIMIT 1'],
        });
      });

      await waitFor(() => expect(titles(embeddable)).toEqual(['traces']));
    });

    it('publishes none when no query reads a dataset', async () => {
      const { embeddable } = await buildEmbeddable({
        ...baseState,
        esql_query: ['ROW greeting = "hello"'],
      });

      await act(async () => {});
      expect(embeddable.api.dataSources$.getValue()).toBeUndefined();
      expect(mockForDataset).not.toHaveBeenCalled();
    });

    it('publishes none when the panel has no query', async () => {
      const { embeddable } = await buildEmbeddable({ ...baseState, esql_query: undefined });

      await act(async () => {});
      expect(embeddable.api.dataSources$.getValue()).toBeUndefined();
      expect(mockForDataset).not.toHaveBeenCalled();
    });

    it('follows the additional queries when they change', async () => {
      const { embeddable } = await buildEmbeddable(baseState);
      await waitFor(() => expect(titles(embeddable)).toEqual(['logs']));

      act(() => {
        embeddable.api.applySerializedState({
          ...baseState,
          esql_query: ['FROM logs | LIMIT 1', 'FROM metrics | LIMIT 1'],
        });
      });
      await waitFor(() => expect(titles(embeddable)).toEqual(['logs', 'metrics']));
    });

    it('does not resolve the sources again when nothing about the queries changed', async () => {
      const { embeddable } = await buildEmbeddable({
        ...baseState,
        esql_query: ['FROM logs | LIMIT 1', 'FROM metrics | LIMIT 1'],
      });
      await waitFor(() => expect(titles(embeddable)).toEqual(['logs', 'metrics']));
      const calls = mockForDataset.mock.calls.length;

      act(() => {
        embeddable.api.applySerializedState({
          ...baseState,
          esql_query: ['FROM logs | LIMIT 1', 'FROM metrics | LIMIT 1'],
        });
      });
      await act(async () => {});

      expect(mockForDataset).toHaveBeenCalledTimes(calls);
    });
  });

  // Only the HTTP requests are mocked, so the source goes through the real `EsqlSource` conversion.
  describe('data sources of the real source conversion', () => {
    const columns = [
      { name: '@timestamp', esType: 'date' },
      { name: 'host.name', esType: 'keyword' },
      { name: 'bytes', esType: 'long' },
    ];

    beforeEach(() => {
      mockHttpPost.mockImplementation(async (route: string) =>
        route.endsWith('source_info') ? { columns } : { timeField: '@timestamp' }
      );
    });

    afterEach(() => {
      mockHttpPost.mockReset();
    });

    it('publishes the fields of the dataset of an aggregate query, not its output', async () => {
      const { embeddable } = await buildEmbeddable({
        ...baseState,
        esql_query: ['FROM real-conversion-logs | STATS total = COUNT(*) BY host.name'],
      });

      await waitFor(() => expect(embeddable.api.dataSources$.getValue()).toHaveLength(1));
      const [source] = embeddable.api.dataSources$.getValue() as FilterableSource[];
      const fieldNames = source.fields.map(({ name }) => name);

      expect(source.title).toBe('real-conversion-logs');
      expect(source.timeFieldName).toBe('@timestamp');
      expect(fieldNames).toEqual(expect.arrayContaining(['host.name', 'bytes']));
      expect(fieldNames).not.toContain('total');
      const sourceInfoRequest = mockHttpPost.mock.calls.find(([route]) =>
        String(route).endsWith('source_info')
      );
      expect(JSON.parse(sourceInfoRequest?.[1].body).query).toBe('FROM real-conversion-logs');
    });
  });
  describe('additional queries', () => {
    const multiQueryState = {
      ...baseState,
      esql_query: ['FROM logs | STATS count = COUNT(*)', 'FROM metrics | LIMIT 5'],
    };

    it('round-trips every query through serializeState', async () => {
      const { embeddable } = await buildEmbeddable(multiQueryState);
      expect(embeddable.api.serializeState().esql_query).toEqual(multiQueryState.esql_query);
    });

    it('hands the queries after the first to the renderer', async () => {
      const { embeddable } = await buildEmbeddable(multiQueryState);
      await act(async () => render(<embeddable.Component />));

      expect(capturedComponentProps?.esqlQueries).toEqual([
        'FROM logs | STATS count = COUNT(*)',
        'FROM metrics | LIMIT 5',
      ]);
    });

    it('follows the last saved state on reset', async () => {
      const { embeddable } = await buildEmbeddable(multiQueryState);
      act(() => {
        embeddable.api.applySerializedState(baseState);
      });
      expect(embeddable.api.serializeState().esql_query).toEqual(baseState.esql_query);
    });
  });

  describe('per-panel time range', () => {
    const panelRange = { from: '2026-01-01T00:00:00Z', to: '2026-01-02T00:00:00Z' };
    const dashboardRange = { from: 'now-15m', to: 'now' };
    const parentWithTime = { timeRange$: new BehaviorSubject(dashboardRange) };

    // Publishing timeRange$ is what makes the platform's "Customize time range" action appear,
    // so dropping the manager spread would silently remove the feature.
    it('publishes a writable time range on the api', async () => {
      const { embeddable } = await buildEmbeddable(baseState);
      expect(embeddable.api.timeRange$).toBeDefined();
      expect(typeof embeddable.api.setTimeRange).toBe('function');
    });

    it('round-trips time_range through serializeState', async () => {
      const { embeddable } = await buildEmbeddable({ ...baseState, time_range: panelRange });
      expect(embeddable.api.serializeState().time_range).toEqual(panelRange);
    });

    it('renders with the panel override rather than the dashboard range', async () => {
      const { embeddable } = await buildEmbeddable(
        { ...baseState, time_range: panelRange },
        parentWithTime
      );
      await act(async () => render(<embeddable.Component />));

      expect(screen.getByTestId('mockCustomContentComponent')).toHaveAttribute(
        'data-time-range',
        `${panelRange.from}/${panelRange.to}`
      );
    });

    it('falls back to the dashboard range when the panel has no override', async () => {
      const { embeddable } = await buildEmbeddable(baseState, parentWithTime);
      await act(async () => render(<embeddable.Component />));

      expect(screen.getByTestId('mockCustomContentComponent')).toHaveAttribute(
        'data-time-range',
        `${dashboardRange.from}/${dashboardRange.to}`
      );
    });

    describe('dashboard time slice', () => {
      const slice: [number, number] = [
        Date.parse('2026-03-01T10:00:00.000Z'),
        Date.parse('2026-03-01T11:00:00.000Z'),
      ];
      const parentWithSlice = { ...parentWithTime, timeslice$: new BehaviorSubject(slice) };

      it('follows the slider as it moves, and the dashboard range once the slice is cleared', async () => {
        const timeslice$ = new BehaviorSubject<[number, number] | undefined>(slice);
        const { embeddable } = await buildEmbeddable(baseState, { ...parentWithTime, timeslice$ });
        await act(async () => render(<embeddable.Component />));
        const expectRange = (range: string) =>
          waitFor(() =>
            expect(screen.getByTestId('mockCustomContentComponent')).toHaveAttribute(
              'data-time-range',
              range
            )
          );

        await expectRange('2026-03-01T10:00:00.000Z/2026-03-01T11:00:00.000Z');

        await act(async () =>
          timeslice$.next([
            Date.parse('2026-03-01T12:00:00.000Z'),
            Date.parse('2026-03-01T13:00:00.000Z'),
          ])
        );
        await expectRange('2026-03-01T12:00:00.000Z/2026-03-01T13:00:00.000Z');

        await act(async () => timeslice$.next(undefined));
        await expectRange(`${dashboardRange.from}/${dashboardRange.to}`);
      });

      it('opens Discover on the time slice it fetches with', async () => {
        const { embeddable } = await buildEmbeddable(baseState, parentWithSlice);
        await act(async () => render(<embeddable.Component />));

        await waitFor(async () =>
          expect((await embeddable.api.getDiscoverParams())?.timeRange).toEqual(
            expect.objectContaining({
              from: '2026-03-01T10:00:00.000Z',
              to: '2026-03-01T11:00:00.000Z',
            })
          )
        );
      });

      it('keeps its own time range over the time slice', async () => {
        const { embeddable } = await buildEmbeddable(
          { ...baseState, time_range: panelRange },
          parentWithSlice
        );
        await act(async () => render(<embeddable.Component />));
        await waitFor(() => expect(capturedComponentProps?.isFetchContextReady).toBe(true));

        expect(screen.getByTestId('mockCustomContentComponent')).toHaveAttribute(
          'data-time-range',
          `${panelRange.from}/${panelRange.to}`
        );
      });
    });
  });

  describe('search session', () => {
    it("fetches in the dashboard's search session, a new one on each fetch, against the session's now", async () => {
      const reload$ = new Subject<void>();
      const requestSearchSessionId = jest
        .fn()
        .mockResolvedValueOnce('session-1')
        .mockResolvedValueOnce('session-2');
      const { embeddable } = await buildEmbeddable(baseState, {
        searchSessionId$: new BehaviorSubject<string | undefined>(undefined),
        requestSearchSessionId,
        reload$,
      });
      await act(async () => render(<embeddable.Component />));

      await waitFor(() => expect(capturedComponentProps?.searchSessionId).toBe('session-1'));
      expect(requestSearchSessionId).toHaveBeenCalledTimes(1);
      expect(capturedComponentProps?.services?.getNow?.()).toBe(mockSessionStart);

      await act(async () => reload$.next());

      await waitFor(() => expect(capturedComponentProps?.searchSessionId).toBe('session-2'));
      expect(requestSearchSessionId).toHaveBeenCalledTimes(2);
    });
  });

  describe('inspector', () => {
    it('exposes the standard Inspect API with a request adapter when the panel has a query', async () => {
      const { embeddable } = await buildEmbeddable(baseState);

      expect(apiHasInspectorAdapters(embeddable.api)).toBe(true);
      expect(embeddable.api.getInspectorAdapters()?.requests).toBeInstanceOf(RequestAdapter);
    });

    it('offers no Inspect entry for a static panel, which makes no request', async () => {
      const { embeddable } = await buildEmbeddable({ ...baseState, esql_query: undefined });

      expect(embeddable.api.getInspectorAdapters()).toBeUndefined();
    });

    it('starts offering Inspect once a query is added', async () => {
      const { embeddable } = await buildEmbeddable({ ...baseState, esql_query: undefined });

      embeddable.api.applySerializedState({ ...baseState, esql_query: ['FROM logs | LIMIT 1'] });

      expect(embeddable.api.getInspectorAdapters()?.requests).toBeInstanceOf(RequestAdapter);
    });

    it('hands the same adapter to the renderer that the Inspect API returns', async () => {
      const { embeddable } = await buildEmbeddable(baseState);
      await act(async () => render(<embeddable.Component />));

      expect(capturedComponentProps?.requestAdapter).toBe(
        embeddable.api.getInspectorAdapters()?.requests
      );
    });
  });

  describe('view mode', () => {
    const parentWithViewMode = (viewMode: string) => ({ viewMode$: new BehaviorSubject(viewMode) });

    it.each([
      ['edit', 'true'],
      ['view', 'true'],
      ['non-interactive', 'false'],
    ])('sets isInteractive for the %s view mode', async (viewMode, expected) => {
      const { embeddable } = await buildEmbeddable(baseState, parentWithViewMode(viewMode));
      await act(async () => render(<embeddable.Component />));

      expect(screen.getByTestId('mockCustomContentComponent')).toHaveAttribute(
        'data-is-interactive',
        expected
      );
    });
  });

  describe('interactions', () => {
    let mockForDataset: jest.SpyInstance;

    beforeEach(() => {
      // The dataset of `FROM logs`, with a field a click can filter on.
      const hostField = { name: 'host.name', type: 'string', filterable: true };
      mockForDataset = jest.spyOn(EsqlSource, 'forDataset').mockResolvedValue({
        kind: 'esql',
        toFilterableSource: async () => ({
          kind: 'esql',
          id: 'logs',
          title: 'logs',
          fields: [hostField],
          getFieldByName: (name: string) => (name === hostField.name ? hostField : undefined),
          isTimeBased: () => false,
        }),
      } as unknown as EsqlSource);
    });

    afterEach(() => {
      mockForDataset.mockRestore();
    });

    it('offers the renderer the actions the host runs', async () => {
      const { embeddable } = await buildEmbeddable(baseState);
      await act(async () => render(<embeddable.Component />));

      expect(capturedComponentProps?.interactionActions).toEqual(['filter']);
    });

    it('applies a filter built from the panel data sources', async () => {
      const { embeddable } = await buildEmbeddable(baseState);
      await waitFor(() => expect(embeddable.api.dataSources$.getValue()).toBeDefined());
      await act(async () => render(<embeddable.Component />));

      await act(async () =>
        capturedComponentProps?.onInteraction?.({
          action: 'filter',
          field: 'host.name',
          value: 'a',
          negate: false,
        })
      );

      expect(mockExecuteTriggerActions).toHaveBeenCalledWith('on_apply_filter', {
        filters: [
          expect.objectContaining({
            meta: expect.objectContaining({ index: 'logs' }),
            query: { match_phrase: { 'host.name': 'a' } },
          }),
        ],
        embeddable: expect.objectContaining({ uuid: 'test-uuid' }),
      });
    });
  });

  // Screenshotting marks a panel render-complete as soon as `dataLoading$` is falsy, so reporting
  // would capture an empty panel if this defaulted to false.
  describe('dataLoading$', () => {
    it('starts loading before the first fetch resolves', async () => {
      const { embeddable } = await buildEmbeddable(baseState);
      expect(embeddable.api.dataLoading$.getValue()).toBe(true);
    });

    it('follows the rendered content loading state', async () => {
      const { embeddable } = await buildEmbeddable(baseState);
      await act(async () => render(<embeddable.Component />));

      await act(async () => capturedComponentProps?.onLoadingChange?.(false));
      expect(embeddable.api.dataLoading$.getValue()).toBe(false);

      await act(async () => capturedComponentProps?.onLoadingChange?.(true));
      expect(embeddable.api.dataLoading$.getValue()).toBe(true);
    });
  });

  describe('anyStateChange$', () => {
    it('does not emit on initial subscribe', async () => {
      const { embeddable } = await buildEmbeddable(baseState);
      const listener = jest.fn();
      embeddable.api.anyStateChange$.subscribe(listener);
      expect(listener).not.toHaveBeenCalled();
    });

    it('emits when esqlQuery changes via applySerializedState', async () => {
      const { embeddable } = await buildEmbeddable(baseState);
      const listener = jest.fn();
      embeddable.api.anyStateChange$.subscribe(listener);

      act(() => {
        embeddable.api.applySerializedState({
          ...baseState,
          esql_query: ['FROM metrics | LIMIT 10'],
        });
      });

      expect(listener).toHaveBeenCalled();
    });

    it('emits when template changes via applySerializedState', async () => {
      const { embeddable } = await buildEmbeddable(baseState);
      const listener = jest.fn();
      embeddable.api.anyStateChange$.subscribe(listener);

      act(() => {
        embeddable.api.applySerializedState({ ...baseState, template: 'changed' });
      });

      expect(listener).toHaveBeenCalled();
    });
  });

  describe('Component', () => {
    it('passes esqlQuery and savedTemplate to CustomContentComponent', async () => {
      const { embeddable } = await buildEmbeddable(baseState);
      await act(async () => render(<embeddable.Component />));

      const el = screen.getByTestId('mockCustomContentComponent');
      expect(el).toHaveAttribute('data-esql-query', baseState.esql_query?.[0]);
      expect(el).toHaveAttribute('data-saved-template', '<div>static html</div>');
    });
  });

  describe('Explore in Discover', () => {
    it('opens its one query in Discover', async () => {
      const { embeddable } = await buildEmbeddable(baseState);

      expect(embeddable.api.canOpenInDiscover$.getValue()).toBe(true);
      expect(await embeddable.api.getDiscoverParams()).toEqual({
        query: { esql: 'FROM logs | STATS count = COUNT(*)' },
        timeRange: undefined,
        esqlApproximation: false,
      });
    });

    it.each([
      ['no query', []],
      ['several queries', ['FROM a', 'FROM b']],
    ])('cannot be opened in Discover with %s', async (_, esqlQuery) => {
      const { embeddable } = await buildEmbeddable({ ...baseState, esql_query: esqlQuery });

      expect(embeddable.api.canOpenInDiscover$.getValue()).toBe(false);
      expect(await embeddable.api.getDiscoverParams()).toBeUndefined();
    });

    it('follows the queries as they change', async () => {
      const { embeddable } = await buildEmbeddable(baseState);

      act(() =>
        embeddable.api.applySerializedState({ ...baseState, esql_query: ['FROM a', 'FROM b'] })
      );
      expect(embeddable.api.canOpenInDiscover$.getValue()).toBe(false);

      act(() => embeddable.api.applySerializedState({ ...baseState, esql_query: ['FROM a'] }));
      expect(embeddable.api.canOpenInDiscover$.getValue()).toBe(true);
    });

    it("opens with the filters it fetches with, leaving out another section's", async () => {
      const ownFilter = {
        meta: { type: 'phrase', key: 'status', params: { query: 'active' } },
        query: { match_phrase: { status: 'active' } },
      };
      const otherSectionFilter = {
        meta: { type: 'phrase', key: 'host', params: { query: 'x' }, group: 'section-b' },
        query: { match_phrase: { host: 'x' } },
      };
      const { embeddable } = await buildEmbeddable(baseState, {
        timeRange$: new BehaviorSubject({ from: 'now-7d', to: 'now' }),
        query$: new BehaviorSubject(undefined),
        filters$: new BehaviorSubject([otherSectionFilter, ownFilter]),
      });
      await act(async () => render(<embeddable.Component />));

      await waitFor(async () =>
        expect((await embeddable.api.getDiscoverParams())?.query).toEqual({
          esql: 'FROM logs\n| WHERE `status` : "active" | STATS count = COUNT(*)',
        })
      );
    });
  });

  describe('fetch context', () => {
    it('holds the panel back until the dashboard publishes its control values', async () => {
      const isFetchPaused$ = new BehaviorSubject(true);
      const region = { key: 'region', value: 'All', type: ESQLVariableType.VALUES };
      const esqlVariables$ = new BehaviorSubject([region]);
      const { embeddable } = await buildEmbeddable(baseState, { isFetchPaused$, esqlVariables$ });
      await act(async () => render(<embeddable.Component />));
      // Give fetch$ and the batched props time to land, so false means held back, not just early.
      await act(async () => new Promise((resolve) => setTimeout(resolve, 0)));
      await act(async () => new Promise((resolve) => setTimeout(resolve, 0)));

      expect(capturedComponentProps?.isFetchContextReady).toBe(false);

      await act(async () => isFetchPaused$.next(false));

      await waitFor(() => {
        expect(capturedComponentProps?.isFetchContextReady).toBe(true);
        expect(capturedComponentProps?.esqlVariables).toEqual([region]);
      });
    });

    describe('generating with AI before the dashboard publishes its control values', () => {
      const region = { key: 'region', value: 'All', type: ESQLVariableType.VALUES };
      const flush = () => act(async () => new Promise((resolve) => setTimeout(resolve, 0)));
      const withRegion = expect.objectContaining({
        attachments: [
          expect.objectContaining({ data: expect.objectContaining({ esql_variables: [region] }) }),
        ],
      });

      const setUp = async () => {
        const openChat = jest.fn();
        mockAgentBuilder = {
          openChat,
          events: {
            ui: { activeConversation$: new BehaviorSubject(null) },
            getChatEvents$: jest.fn(() => new Subject()),
          },
        };
        const isFetchPaused$ = new BehaviorSubject(true);
        const { embeddable } = await buildEmbeddable(
          { ...baseState, template: undefined },
          { isFetchPaused$, esqlVariables$: new BehaviorSubject([region]) }
        );
        await act(async () => render(<embeddable.Component />));
        await flush();
        return { embeddable, openChat, isFetchPaused$ };
      };

      it('keeps the button on the empty panel, and opens the chat with the controls once they load', async () => {
        const { openChat, isFetchPaused$ } = await setUp();
        expect(capturedComponentProps?.isAiAvailable).toBe(true);

        act(() => {
          capturedComponentProps?.onGenerateWithChat?.();
        });
        await flush();
        expect(openChat).not.toHaveBeenCalled();

        await act(async () => isFetchPaused$.next(false));

        await waitFor(() => expect(openChat).toHaveBeenCalledWith(withRegion));
        expect(openChat).toHaveBeenCalledTimes(1);
      });

      it('waits for the controls when the chat is opened from the edit flyout', async () => {
        const { embeddable, openChat, isFetchPaused$ } = await setUp();
        await act(async () => embeddable.api.onEdit({ isNewPanel: true }));
        await renderFlyoutContent();

        act(() => {
          capturedFlyoutProps?.onGenerateWithChat?.('<p>draft</p>', ['FROM logs']);
        });
        await flush();
        expect(openChat).not.toHaveBeenCalled();

        await act(async () => isFetchPaused$.next(false));

        await waitFor(() => expect(openChat).toHaveBeenCalledWith(withRegion));
      });
    });

    it('counts a visible panel waiting for the dashboard controls as loading, so exports wait for it', async () => {
      const { embeddable } = await buildEmbeddable(baseState, {
        isFetchPaused$: new BehaviorSubject(true),
      });
      await act(async () => render(<embeddable.Component />));

      await act(async () => capturedComponentProps?.onLoadingChange?.(true));
      expect(embeddable.api.dataLoading$.getValue()).toBe(true);

      await act(async () => capturedComponentProps?.onLoadingChange?.(false));
      expect(embeddable.api.dataLoading$.getValue()).toBe(false);
    });

    it('reloads with the dashboard, but not while deferred offscreen, catching up once visible', async () => {
      const reload$ = new Subject<void>();
      const isPausedOffscreen$ = new BehaviorSubject(false);
      const { embeddable } = await buildEmbeddable(
        baseState,
        { reload$ },
        { isFetchPaused$: isPausedOffscreen$ }
      );
      await act(async () => render(<embeddable.Component />));
      await waitFor(() => expect(capturedComponentProps?.isFetchContextReady).toBe(true));
      expect(capturedComponentProps?.generationVersion).toBe(0);

      await act(async () => reload$.next());
      await waitFor(() => expect(capturedComponentProps?.generationVersion).toBe(1));

      await act(async () => {
        isPausedOffscreen$.next(true);
        reload$.next();
        reload$.next();
      });
      await new Promise((resolve) => setTimeout(resolve, 50));
      expect(capturedComponentProps?.generationVersion).toBe(1);

      await act(async () => isPausedOffscreen$.next(false));
      await waitFor(() => expect(capturedComponentProps?.generationVersion).toBe(2));
    });

    it('keeps a request in flight counted as loading when the panel scrolls offscreen', async () => {
      const isPausedOffscreen$ = new BehaviorSubject(false);
      const { embeddable } = await buildEmbeddable(
        baseState,
        {},
        { isFetchPaused$: isPausedOffscreen$ }
      );
      await act(async () => render(<embeddable.Component />));
      await waitFor(() => expect(capturedComponentProps?.isFetchContextReady).toBe(true));

      await act(async () => capturedComponentProps?.onLoadingChange?.(true));
      await act(async () => isPausedOffscreen$.next(true));
      expect(embeddable.api.dataLoading$.getValue()).toBe(true);

      await act(async () => capturedComponentProps?.onLoadingChange?.(false));
      expect(embeddable.api.dataLoading$.getValue()).toBe(false);
    });

    it('does not count a panel deferred offscreen as loading until it becomes visible', async () => {
      const isPausedOffscreen$ = new BehaviorSubject(true);
      const { embeddable } = await buildEmbeddable(
        baseState,
        {},
        { isFetchPaused$: isPausedOffscreen$ }
      );
      await act(async () => render(<embeddable.Component />));

      await act(async () => capturedComponentProps?.onLoadingChange?.(true));
      expect(embeddable.api.dataLoading$.getValue()).toBe(false);

      await act(async () => isPausedOffscreen$.next(false));
      expect(embeddable.api.dataLoading$.getValue()).toBe(true);
    });
  });

  describe('flyout integration', () => {
    it('reports a template of only whitespace as no template when the flyout opens', async () => {
      const { embeddable } = await buildEmbeddable({ ...baseState, template: ' \n ' });
      await act(async () => render(<embeddable.Component />));

      await act(async () => embeddable.api.onEdit());

      expect(mockTelemetry.trackEditFlyoutOpened).toHaveBeenCalledWith(
        expect.objectContaining({ hasTemplate: false })
      );
    });

    it('`onEdit` calls openLazyFlyout with focusedPanelId and renders the flyout', async () => {
      const { embeddable } = await buildEmbeddable(baseState);
      await act(async () => render(<embeddable.Component />));

      expect(capturedOpenLazyFlyoutArgs).toBeUndefined();

      await act(async () => embeddable.api.onEdit());
      expect(capturedOpenLazyFlyoutArgs?.flyoutProps?.focusedPanelId).toBe('test-uuid');
      expect(mockTelemetry.trackEditFlyoutOpened).toHaveBeenCalledWith({
        isNewPanel: false,
        hasTemplate: true,
        hasEsqlQuery: true,
        esqlQueryCount: 1,
      });

      await renderFlyoutContent();
      expect(screen.getByTestId('mockEditCustomContentFlyout')).toBeInTheDocument();
    });

    it('`onSave` updates state and closes the flyout', async () => {
      const { embeddable } = await buildEmbeddable(baseState);
      await act(async () => render(<embeddable.Component />));

      await act(async () => embeddable.api.onEdit());
      await renderFlyoutContent();

      await act(async () =>
        capturedFlyoutProps!.onSave(['FROM metrics | LIMIT 10', 'FROM logs'], '<div>new</div>')
      );

      const state = embeddable.api.serializeState();
      expect(state.esql_query).toEqual(['FROM metrics | LIMIT 10', 'FROM logs']);
      expect(state.template).toBe('<div>new</div>');
    });

    it('`onClose` closes the flyout', async () => {
      const { embeddable } = await buildEmbeddable(baseState);
      await act(async () => render(<embeddable.Component />));

      await act(async () => embeddable.api.onEdit());
      await renderFlyoutContent();

      await act(async () => capturedFlyoutProps!.onClose());
      await act(async () => mockFlyoutOnClose);
    });

    it('cancelling a new panel via the Cancel button removes it from the parent', async () => {
      const removePanel = jest.fn();
      mockApiIsPresentationContainer.mockReturnValue(true);
      const { embeddable } = await buildEmbeddable(baseState, { removePanel });
      await act(async () => render(<embeddable.Component />));

      await act(async () => embeddable.api.onEdit({ isNewPanel: true }));
      await renderFlyoutContent();

      await act(async () => capturedFlyoutProps!.onClose());
      await act(async () => mockFlyoutOnClose);
      expect(removePanel).toHaveBeenCalledWith('test-uuid');
      expect(mockTelemetry.trackEditCancelled).toHaveBeenCalledWith({
        isNewPanel: true,
        panelRemoved: true,
      });
    });

    it('dismissing a new panel via ESC/X removes it from the parent', async () => {
      const removePanel = jest.fn();
      mockApiIsPresentationContainer.mockReturnValue(true);
      const { embeddable } = await buildEmbeddable(baseState, { removePanel });
      await act(async () => render(<embeddable.Component />));

      await act(async () => embeddable.api.onEdit({ isNewPanel: true }));
      await renderFlyoutContent();

      await closeFlyout();
      expect(removePanel).toHaveBeenCalledWith('test-uuid');
    });

    it('cancelling an existing panel does not remove it', async () => {
      const removePanel = jest.fn();
      mockApiIsPresentationContainer.mockReturnValue(true);
      const { embeddable } = await buildEmbeddable(baseState, { removePanel });
      await act(async () => render(<embeddable.Component />));

      await act(async () => embeddable.api.onEdit());
      await renderFlyoutContent();

      await act(async () => capturedFlyoutProps!.onClose());
      await act(async () => mockFlyoutOnClose);
      expect(removePanel).not.toHaveBeenCalled();
      expect(mockTelemetry.trackEditCancelled).toHaveBeenCalledWith({
        isNewPanel: false,
        panelRemoved: false,
      });
    });

    it('saving a new panel does not remove it', async () => {
      const removePanel = jest.fn();
      mockApiIsPresentationContainer.mockReturnValue(true);
      const { embeddable } = await buildEmbeddable(baseState, { removePanel });
      await act(async () => render(<embeddable.Component />));

      await act(async () => embeddable.api.onEdit({ isNewPanel: true }));
      await renderFlyoutContent();

      await act(async () => capturedFlyoutProps!.onSave(['FROM logs'], '<div>saved</div>'));
      await act(async () => mockFlyoutOnClose);
      expect(removePanel).not.toHaveBeenCalled();
    });

    it('saving a new panel does not remove it on subsequent cancel', async () => {
      const removePanel = jest.fn();
      mockApiIsPresentationContainer.mockReturnValue(true);
      const { embeddable } = await buildEmbeddable(baseState, { removePanel });
      await act(async () => render(<embeddable.Component />));

      await act(async () => embeddable.api.onEdit({ isNewPanel: true }));
      await renderFlyoutContent();
      await act(async () => capturedFlyoutProps!.onSave(['FROM logs'], '<div>saved</div>'));
      await act(async () => mockFlyoutOnClose);

      capturedOpenLazyFlyoutArgs = undefined;
      await act(async () => embeddable.api.onEdit());
      await renderFlyoutContent();

      await act(async () => capturedFlyoutProps!.onClose());
      await act(async () => mockFlyoutOnClose);
      expect(removePanel).not.toHaveBeenCalled();
    });

    it('clicking "Generate with chat" from the flyout calls openChat and closes the flyout', async () => {
      const openChat = jest.fn();
      mockAgentBuilder = {
        openChat,
        events: {
          ui: { activeConversation$: new BehaviorSubject(null) },
          getChatEvents$: jest.fn(() => new Subject()),
        },
      };
      const { embeddable } = await buildEmbeddable(baseState);
      await act(async () => render(<embeddable.Component />));

      await act(async () => embeddable.api.onEdit());
      await renderFlyoutContent();

      await act(async () => capturedFlyoutProps!.onGenerateWithChat?.('draft', []));

      expect(openChat).toHaveBeenCalledWith(expect.objectContaining({ newConversation: true }));
    });

    it('gives the flyout the additional queries of the panel, so its preview can fetch them', async () => {
      const { embeddable } = await buildEmbeddable({
        ...baseState,
        esql_query: ['FROM a', 'FROM b', 'FROM c'],
      });
      await act(async () => render(<embeddable.Component />));

      await act(async () => embeddable.api.onEdit());
      await renderFlyoutContent();

      expect(capturedFlyoutProps?.esqlQueries).toEqual(['FROM a', 'FROM b', 'FROM c']);
    });

    it('publishes every query of the panel, so a control finds the panel by any of them', async () => {
      const { embeddable } = await buildEmbeddable({
        ...baseState,
        esql_query: ['FROM a | WHERE x == ?host', 'FROM b | WHERE y == ?region'],
      });

      expect(embeddable.api.esql$.getValue()).toEqual([
        { esql: 'FROM a | WHERE x == ?host' },
        { esql: 'FROM b | WHERE y == ?region' },
      ]);
    });

    it('removes every query when the editor saves none, so a query added later does not bring them back', async () => {
      const { embeddable } = await buildEmbeddable({
        ...baseState,
        esql_query: ['FROM a', 'FROM b'],
      });
      await act(async () => render(<embeddable.Component />));

      await act(async () => embeddable.api.onEdit());
      await renderFlyoutContent();
      await act(async () => capturedFlyoutProps!.onSave([], '<div>static</div>'));
      expect(embeddable.api.serializeState().esql_query).toBeUndefined();

      await act(async () => embeddable.api.onEdit());
      await renderFlyoutContent();
      await act(async () => capturedFlyoutProps!.onSave(['FROM c'], '<div>dynamic</div>'));

      expect(embeddable.api.serializeState().esql_query).toEqual(['FROM c']);
    });

    it('hands the flyout the same list of queries when an update leaves them as they were', async () => {
      const state = { ...baseState, esql_query: ['FROM a', 'FROM b'] };
      const { embeddable } = await buildEmbeddable(state);
      await act(async () => render(<embeddable.Component />));
      const openedWith = async () => {
        await act(async () => embeddable.api.onEdit());
        await renderFlyoutContent();
        return capturedFlyoutProps?.esqlQueries;
      };

      const before = await openedWith();
      act(() => embeddable.api.applySerializedState({ ...state }));
      const after = await openedWith();

      expect(before).toEqual(['FROM a', 'FROM b']);
      expect(after).toBe(before);
    });

    it('sends the queries of the flyout draft to the chat', async () => {
      const openChat = jest.fn();
      mockAgentBuilder = {
        openChat,
        events: {
          ui: { activeConversation$: new BehaviorSubject(null) },
          getChatEvents$: jest.fn(() => new Subject()),
        },
      };
      const { embeddable } = await buildEmbeddable({
        ...baseState,
        esql_query: ['FROM a', 'FROM b', 'FROM c'],
      });
      await act(async () => render(<embeddable.Component />));

      await act(async () => embeddable.api.onEdit());
      await renderFlyoutContent();

      await act(async () =>
        capturedFlyoutProps!.onGenerateWithChat?.('draft', ['FROM a', 'FROM b', 'FROM c'])
      );

      expect(openChat.mock.calls[0][0].attachments[0].data).toMatchObject({
        esql_query: 'FROM a',
        additional_esql_queries: ['FROM b', 'FROM c'],
      });
    });

    it('clicking "Generate with chat" from the flyout on a new panel does not remove it', async () => {
      const removePanel = jest.fn();
      const openChat = jest.fn();
      mockApiIsPresentationContainer.mockReturnValue(true);
      mockAgentBuilder = {
        openChat,
        events: {
          ui: { activeConversation$: new BehaviorSubject(null) },
          getChatEvents$: jest.fn(() => new Subject()),
        },
      };
      const { embeddable } = await buildEmbeddable(baseState, { removePanel });
      await act(async () => render(<embeddable.Component />));

      await act(async () => embeddable.api.onEdit({ isNewPanel: true }));
      await renderFlyoutContent();

      await act(async () => capturedFlyoutProps!.onGenerateWithChat?.('draft', []));
      await act(async () => mockFlyoutOnClose);

      expect(openChat).toHaveBeenCalled();
      expect(removePanel).not.toHaveBeenCalled();
    });
  });

  describe('agent event subscription', () => {
    const buildUpdateEvent = (
      embeddableId: string,
      panelTemplate: string,
      customEvent: string = CUSTOM_CONTENT_UPDATED_UI_EVENT,
      queries: { esql_query?: string; additional_esql_queries?: string[] } = {}
    ) => ({
      type: ChatEventType.toolUi,
      data: {
        tool_id: 'custom_content_update_panel',
        tool_call_id: 'tool-call-1',
        custom_event: customEvent,
        data: {
          attachmentId: 'att-1',
          data: { panel_template: panelTemplate, embeddable_id: embeddableId, ...queries },
        },
      },
    });

    // `useBatchedPublishingSubjects` flushes on the next macrotask
    const flush = () => new Promise((resolve) => setTimeout(resolve, 0));

    const renderGeneratingPanel = async (isNewConversation = false) => {
      const chatEvents$ = new Subject<unknown>();
      const activeConversation$ = new BehaviorSubject<{ id?: string }>({
        id: isNewConversation ? undefined : 'conv-1',
      });
      const getChatEvents$ = jest.fn(() => chatEvents$);
      const openChat = jest.fn();
      mockAgentBuilder = { openChat, events: { ui: { activeConversation$ }, getChatEvents$ } };

      const { embeddable } = await buildEmbeddable(baseState);
      await act(async () => render(<embeddable.Component />));
      await act(async () => capturedComponentProps?.onGenerateWithChat?.());
      await act(async () => {
        openChat.mock.calls[0][0].onSubmit();
        await flush();
      });

      const emit = (...events: unknown[]) =>
        act(async () => {
          events.forEach((event) => chatEvents$.next(event));
          await flush();
        });
      return { embeddable, emit, activeConversation$, getChatEvents$, openChat };
    };

    const expectGenerating = (isGenerating: boolean) =>
      expect(screen.getByTestId('mockCustomContentComponent')).toHaveAttribute(
        'data-is-generating',
        String(isGenerating)
      );

    it('applies only its own update and then clears the generating state', async () => {
      const { embeddable, emit } = await renderGeneratingPanel();

      await emit(
        buildUpdateEvent('other-uuid', '<p>not mine</p>'),
        buildUpdateEvent('test-uuid', '<p>other event</p>', 'workflow:yaml_changed')
      );
      expect(embeddable.api.serializeState().template).toBe('<div>static html</div>');
      expectGenerating(true);

      await emit(buildUpdateEvent('test-uuid', '<p>mine</p>'));
      expect(embeddable.api.serializeState().template).toBe('<p>mine</p>');
      expect(mockTelemetry.trackAgentUpdateApplied).toHaveBeenCalledTimes(1);
      expect(mockTelemetry.trackAgentUpdateApplied).toHaveBeenCalledWith({
        hasEsqlQuery: false,
        esqlQueryCount: 0,
        templateSizeBytes: '<p>mine</p>'.length,
      });
      expectGenerating(false);
    });

    it('applies the queries of an update, including the additional ones', async () => {
      const { embeddable, emit } = await renderGeneratingPanel();

      await emit(
        buildUpdateEvent('test-uuid', '<p>mine</p>', CUSTOM_CONTENT_UPDATED_UI_EVENT, {
          esql_query: 'FROM a',
          additional_esql_queries: ['FROM b'],
        })
      );

      expect(embeddable.api.serializeState().esql_query).toEqual(['FROM a', 'FROM b']);
      expect(mockTelemetry.trackAgentUpdateApplied).toHaveBeenCalledWith({
        hasEsqlQuery: true,
        esqlQueryCount: 2,
        templateSizeBytes: '<p>mine</p>'.length,
      });
    });

    it('ignores additional queries that come without a main query, and does not keep them for later', async () => {
      const { embeddable, emit } = await renderGeneratingPanel();

      await emit(
        buildUpdateEvent('test-uuid', '<p>static</p>', CUSTOM_CONTENT_UPDATED_UI_EVENT, {
          additional_esql_queries: ['FROM b'],
        })
      );
      expect(embeddable.api.serializeState().esql_query).toBeUndefined();

      // A query added later in the editor must not bring the ignored ones back.
      await act(async () => embeddable.api.onEdit());
      await renderFlyoutContent();
      await act(async () => capturedFlyoutProps!.onSave(['FROM a'], '<div>dynamic</div>'));

      expect(embeddable.api.serializeState().esql_query).toEqual(['FROM a']);
    });

    it('clears the additional queries when the update carries none', async () => {
      const { embeddable, emit } = await renderGeneratingPanel();
      act(() => {
        embeddable.api.applySerializedState({ ...baseState, esql_query: ['FROM a', 'FROM b'] });
      });

      await emit(
        buildUpdateEvent('test-uuid', '<p>mine</p>', CUSTOM_CONTENT_UPDATED_UI_EVENT, {
          esql_query: 'FROM a',
        })
      );

      expect(embeddable.api.serializeState().esql_query).toEqual(['FROM a']);
    });

    const buildToolCallEvent = (toolId: string, params: Record<string, unknown>) => ({
      type: 'tool_call',
      data: { tool_call_id: 'tool-call-2', tool_id: toolId, params },
    });

    it('does not show the generating state again when a later message is submitted', async () => {
      const { emit, openChat } = await renderGeneratingPanel();
      await emit({ type: TimelineEventType.executionTerminated, execution_id: 'e1', data: {} });
      expectGenerating(false);

      await act(async () => {
        openChat.mock.calls[0][0].onSubmit();
        await flush();
      });

      expectGenerating(false);
    });

    it.each([
      ['the update tool', 'custom_content_update_panel', { embeddable_id: 'test-uuid' }],
      [
        'the dashboard tool',
        'platform.dashboard.generate_dashboard',
        { panels: [{ id: 'other-uuid' }, { id: 'test-uuid' }] },
      ],
    ])('shows the generating state when %s targets this panel', async (_, toolId, params) => {
      const { emit } = await renderGeneratingPanel();
      await emit({ type: TimelineEventType.executionTerminated, execution_id: 'e1', data: {} });
      expectGenerating(false);

      await emit(buildToolCallEvent(toolId, params));

      expectGenerating(true);
    });

    it.each([
      ['the update tool', 'custom_content_update_panel', { embeddable_id: 'other-uuid' }],
      [
        'the dashboard tool',
        'platform.dashboard.generate_dashboard',
        { panels: [{ id: 'other-uuid' }] },
      ],
    ])('ignores %s calls that target another panel', async (_, toolId, params) => {
      const { emit } = await renderGeneratingPanel();
      await emit({ type: TimelineEventType.executionTerminated, execution_id: 'e1', data: {} });

      await emit(buildToolCallEvent(toolId, params));

      expectGenerating(false);
    });

    it('applies the update from the first run of a new conversation', async () => {
      const { embeddable, emit, activeConversation$, getChatEvents$ } =
        await renderGeneratingPanel(true);
      expect(getChatEvents$).not.toHaveBeenCalled();

      // The chat creates the conversation before sending, so its id is published before the run streams
      await act(async () => activeConversation$.next({ id: 'new-conv' }));
      await emit(buildUpdateEvent('test-uuid', '<p>first run</p>'));

      expect(getChatEvents$).toHaveBeenCalledWith('new-conv');
      expect(embeddable.api.serializeState().template).toBe('<p>first run</p>');
      expectGenerating(false);
    });

    it.each([
      TimelineEventType.executionTerminated,
      TimelineEventType.executionFailed,
      TimelineEventType.executionAborted,
    ])('clears the generating state on %s', async (type) => {
      const { embeddable, emit } = await renderGeneratingPanel();

      await emit({ type, execution_id: 'exec-1', data: {} });

      expectGenerating(false);
      expect(embeddable.api.serializeState().template).toBe('<div>static html</div>');
    });
  });

  describe('handleGenerateWithChat', () => {
    it('shows a generating state while the panel chat round is running', async () => {
      const openChat = jest.fn();
      mockAgentBuilder = {
        openChat,
        events: {
          ui: { activeConversation$: new BehaviorSubject(null) },
          getChatEvents$: jest.fn(() => new Subject()),
        },
      };

      const { embeddable } = await buildEmbeddable(baseState);
      await act(async () => render(<embeddable.Component />));
      await act(async () => capturedComponentProps?.onGenerateWithChat?.());

      await act(async () => {
        openChat.mock.calls[0][0].onSubmit();
        await new Promise((resolve) => setTimeout(resolve, 0));
      });
      expect(screen.getByTestId('mockCustomContentComponent')).toHaveAttribute(
        'data-is-generating',
        'true'
      );

      await act(async () => {
        openChat.mock.calls[0][0].onClose();
        await new Promise((resolve) => setTimeout(resolve, 0));
      });
      expect(screen.getByTestId('mockCustomContentComponent')).toHaveAttribute(
        'data-is-generating',
        'false'
      );
    });

    it('clicking "Generate with chat" from the empty prompt on a new panel does not remove it', async () => {
      const removePanel = jest.fn();
      const openChat = jest.fn();
      mockApiIsPresentationContainer.mockReturnValue(true);
      mockAgentBuilder = {
        openChat,
        events: {
          ui: { activeConversation$: new BehaviorSubject(null) },
          getChatEvents$: jest.fn(() => new Subject()),
        },
      };
      // clearOverlays simulates overlay tracker closing the flyout
      const clearOverlays = jest.fn(() => mockFlyoutClose());
      const { embeddable } = await buildEmbeddable(baseState, {
        removePanel,
        clearOverlays,
        openOverlay: jest.fn(),
      });
      await act(async () => render(<embeddable.Component />));

      // Simulate new-panel flyout being open
      await act(async () => embeddable.api.onEdit({ isNewPanel: true }));
      await renderFlyoutContent();

      // User clicks "Generate with chat" from the panel's empty state (not the flyout).
      // handleGenerateWithChat sets isRetained=true then calls clearOverlays() which
      // closes the flyout, resolving flyoutRef.onClose.
      await act(async () => capturedComponentProps?.onGenerateWithChat?.());
      await act(async () => mockFlyoutOnClose);

      expect(openChat).toHaveBeenCalled();
      expect(removePanel).not.toHaveBeenCalled();
    });

    it('opens the agent builder with the correct attachment', async () => {
      const openChat = jest.fn();
      mockAgentBuilder = {
        openChat,
        events: {
          ui: { activeConversation$: new BehaviorSubject(null) },
          getChatEvents$: jest.fn(() => new Subject()),
        },
      };

      const { embeddable } = await buildEmbeddable(baseState);
      await act(async () => render(<embeddable.Component />));

      await act(async () => capturedComponentProps?.onGenerateWithChat?.());

      expect(openChat).toHaveBeenCalledWith(
        expect.objectContaining({
          attachments: expect.arrayContaining([
            expect.objectContaining({
              data: expect.objectContaining({ embeddable_id: 'test-uuid' }),
            }),
          ]),
          // Which stored conversation gets restored depends on the entry point the user last used,
          // so refining always starts fresh; the attachments carry the state the agent needs.
          newConversation: true,
        })
      );
      expect(mockTelemetry.trackGenerateWithChatClicked).toHaveBeenCalledWith({
        triggerSource: 'empty_panel',
        hasExistingTemplate: false,
      });
    });

    it('clears overlays (closes edit flyout) before opening the agent builder', async () => {
      const openChat = jest.fn();
      const clearOverlays = jest.fn();
      mockAgentBuilder = {
        openChat,
        events: {
          ui: { activeConversation$: new BehaviorSubject(null) },
          getChatEvents$: jest.fn(() => new Subject()),
        },
      };

      const { embeddable } = await buildEmbeddable(baseState, {
        clearOverlays,
        openOverlay: jest.fn(),
      });
      await act(async () => render(<embeddable.Component />));

      await act(async () => capturedComponentProps?.onGenerateWithChat?.());

      expect(clearOverlays).toHaveBeenCalled();
      expect(openChat).toHaveBeenCalled();
    });

    it('does nothing when agentBuilder is unavailable (no throw)', async () => {
      mockAgentBuilder = undefined;
      const { embeddable } = await buildEmbeddable(baseState);
      await act(async () => render(<embeddable.Component />));

      await expect(
        act(async () => capturedComponentProps?.onGenerateWithChat?.())
      ).resolves.not.toThrow();
    });
  });
});
