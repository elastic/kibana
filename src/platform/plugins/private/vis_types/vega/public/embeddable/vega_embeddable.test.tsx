/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import React from 'react';
import { render, waitFor } from '@testing-library/react';
import { coreMock } from '@kbn/core/public/mocks';
import { dataPluginMock } from '@kbn/data-plugin/public/mocks';
import type { DataView } from '@kbn/data-views-plugin/public';
import { dataViewPluginMocks } from '@kbn/data-views-plugin/public/mocks';
import { initializeDrilldownsManager } from '@kbn/embeddable-plugin/public/drilldowns/drilldowns_manager';
import { AbortReason, SavedObjectNotFound } from '@kbn/kibana-utils-common';
import { FilterStateStore } from '@kbn/es-query';
import { BehaviorSubject, skip } from 'rxjs';
import { ESQLVariableType } from '@kbn/esql-types';
import { getESQLQueryVariables } from '@kbn/esql-utils';
import {
  apiHasLibraryTransforms,
  apiPublishesEsql,
  type ViewMode,
} from '@kbn/presentation-publishing';
import { getMockPresentationContainer } from '@kbn/presentation-publishing/interfaces/containers/mocks';
import { ON_APPLY_FILTER, ON_OPEN_PANEL_MENU } from '@kbn/ui-actions-plugin/common/trigger_ids';
import type { VegaRenderDescriptor } from '../data_model/types';
import type { VegaPluginStartDependencies, VegaVisualizationDependencies } from '../plugin';
import { VEGA_EMBEDDABLE_TYPE } from '@kbn/vega-constants';
import { VEGA_EVENT_APPLY_FILTER } from '../constants';
import type { VegaEvent, VegaEventHandler } from '../types';
import { extractIndexPatternsFromSpec } from '../lib/extract_index_pattern';
import { reportVegaRender } from '../lib/vega_render_telemetry';
import { setDataViews } from '../services';
import type { VegaByReferenceState, VegaByValueState } from '../../server/embeddable/schema';
import type { VegaLegacyReferenceState, VegaPanelState } from '../../common/utils';
import { openVegaLibraryEditor } from '../library/open_vega_library_editor';
import { openVegaEditor } from './open_vega_editor';
import { vegaEmbeddableFactory } from './vega_embeddable';

jest.mock('./open_vega_editor', () => ({
  openVegaEditor: jest.fn(),
}));
jest.mock('../library/open_vega_library_editor', () => ({
  openVegaLibraryEditor: jest.fn(),
}));
jest.mock('../lib/vega_render_telemetry', () => ({ reportVegaRender: jest.fn() }));
jest.mock('../lib/extract_index_pattern', () => ({
  extractIndexPatternsFromSpec: jest.fn(async (): Promise<never[]> => []),
}));

interface MockVegaVisComponentProps {
  fireEvent: VegaEventHandler;
  renderComplete: () => void;
  showWarnings: boolean;
  visData: VegaRenderDescriptor;
}

const mockVegaRequestHandler = jest.fn();
const mockCreateVegaRequestHandler = jest.fn(
  (_deps: unknown, _context: { abortSignal: AbortSignal; inspectorAdapters: unknown }) =>
    mockVegaRequestHandler
);
let mockVegaVisComponentProps: MockVegaVisComponentProps | undefined;

jest.mock('../async_services', () => ({
  createVegaRequestHandler: mockCreateVegaRequestHandler,
  VegaVisComponent: (props: MockVegaVisComponentProps): null => {
    mockVegaVisComponentProps = props;
    return null;
  },
}));

const mockOpenVegaEditor = jest.mocked(openVegaEditor);
const mockOpenVegaLibraryEditor = jest.mocked(openVegaLibraryEditor);
const mockReportVegaRender = jest.mocked(reportVegaRender);
const mockExtractIndexPatterns = jest.mocked(extractIndexPatternsFromSpec);

jest.mock('@kbn/embeddable-plugin/public/kibana_services', () => ({
  core: {
    notifications: { toasts: { addError: jest.fn() } },
    overlays: { openSystemFlyout: jest.fn() },
  },
}));

describe('vegaEmbeddableFactory', () => {
  const executeTriggerActions = jest.fn();

  /**
   * Built fresh per test. The embeddable subscribes to these when it is built but only unsubscribes
   * when its component unmounts, so tests that build without rendering would otherwise keep fetching
   * off the next test's emissions.
   */
  const createParent = () => {
    const query$ = new BehaviorSubject({ language: 'kuery', query: '' });
    const filters$ = new BehaviorSubject([]);
    const timeRange$ = new BehaviorSubject({
      from: 'now-15m',
      to: 'now',
      mode: 'relative' as const,
    });
    const timeslice$ = new BehaviorSubject<[number, number] | undefined>(undefined);
    const esqlVariables$ = new BehaviorSubject<
      Array<{ key: string; value: string; type: ESQLVariableType }> | undefined
    >(undefined);
    const reload$ = new BehaviorSubject<void>(undefined);
    const viewMode$ = new BehaviorSubject<ViewMode>('view');

    return {
      query$,
      filters$,
      timeRange$,
      timeslice$,
      esqlVariables$,
      reload$,
      viewMode$,
      parentApi: {
        ...getMockPresentationContainer(),
        executionContext: { type: 'dashboard' },
        filters$,
        query$,
        reload$,
        timeRange$,
        timeslice$,
        esqlVariables$,
        viewMode$,
      },
    };
  };

  let { query$, filters$, timeRange$, timeslice$, esqlVariables$, reload$, viewMode$, parentApi } =
    createParent();

  // Only forwarded to the request handler and the Vega component, both of which are mocked here.
  const visualizationDependencies = {
    core: coreMock.createSetup(),
    plugins: { data: dataPluginMock.createSetupContract() },
    getServiceSettings: jest.fn(),
  } as unknown as VegaVisualizationDependencies;

  const visData = { isVegaLite: false, useMap: false } as unknown as VegaRenderDescriptor;

  let coreStart = coreMock.createStart();

  const buildEmbeddable = async ({
    spec = { format: 'hjson' as const, value: '{ mark: point }' },
    filters,
    initialState = { spec, filters, title: 'Initial title' },
  }: {
    spec?: VegaByValueState['spec'];
    filters?: VegaByValueState['filters'];
    initialState?: VegaPanelState;
  } = {}) => {
    const factory = vegaEmbeddableFactory(coreStart, {
      uiActions: { executeTriggerActions },
      SearchBar: (() => null) as VegaPluginStartDependencies['unifiedSearch']['ui']['SearchBar'],
      visualizationDependencies,
      libraryEditorDependencies: {} as VegaPluginStartDependencies,
    });
    const uuid = 'vega-panel';

    return factory.buildEmbeddable({
      initializeDrilldownsManager,
      initialState,
      finalizeApi: (api) => ({
        ...api,
        uuid,
        type: VEGA_EMBEDDABLE_TYPE,
        parentApi,
        phase$: new BehaviorSubject(undefined),
      }),
      parentApi,
      uuid,
    });
  };

  /** The abort signal handed to the nth request handler created by the embeddable. */
  const abortSignalFor = (call: number): AbortSignal =>
    mockCreateVegaRequestHandler.mock.calls[call][1].abortSignal;

  beforeEach(() => {
    ({ query$, filters$, timeRange$, timeslice$, esqlVariables$, reload$, viewMode$, parentApi } =
      createParent());
    coreStart = coreMock.createStart();
    mockOpenVegaLibraryEditor.mockReset();
    const dataViews = dataViewPluginMocks.createStartContract();
    dataViews.getDefault = jest.fn(async (): Promise<DataView | null> => null);
    setDataViews(dataViews);
    mockExtractIndexPatterns.mockReset();
    mockExtractIndexPatterns.mockResolvedValue([]);
    executeTriggerActions.mockReset();
    mockOpenVegaEditor.mockReset();
    mockReportVegaRender.mockReset();
    mockCreateVegaRequestHandler.mockClear();
    mockVegaRequestHandler.mockReset();
    mockVegaRequestHandler.mockResolvedValue(visData);
    mockVegaVisComponentProps = undefined;
  });

  it('does not publish the default data view when the spec has none', async () => {
    const dataViews = dataViewPluginMocks.createStartContract();
    dataViews.getDefault = jest.fn(async () => ({ id: 'default-view' }) as DataView);
    setDataViews(dataViews);

    const { api } = await buildEmbeddable({
      spec: { format: 'json', value: { mark: 'point' } },
    });

    await waitFor(() => expect(api.dataSources$.getValue()).toEqual([]));
    expect(dataViews.getDefault).not.toHaveBeenCalled();
  });

  it('keeps data views named by the spec', async () => {
    const fromSpec = [{ id: 'spec-view' }] as DataView[];
    mockExtractIndexPatterns.mockResolvedValue(fromSpec);
    const dataViews = dataViewPluginMocks.createStartContract();
    dataViews.getDefault = jest.fn(async () => ({ id: 'default-view' }) as DataView);
    setDataViews(dataViews);

    const { api } = await buildEmbeddable({
      spec: { format: 'json', value: { data: { url: { index: 'logs-*' } } } },
    });

    await waitFor(() => expect(api.dataSources$.getValue()).toEqual(fromSpec));
    expect(dataViews.getDefault).not.toHaveBeenCalled();
  });

  it('serializes and applies its state', async () => {
    const { api } = await buildEmbeddable();

    api.applySerializedState({
      spec: { format: 'hjson', value: '{ mark: bar }' },
      title: 'Updated title',
      time_range: {
        from: '2025-01-01T00:00:00.000Z',
        to: '2025-01-02T00:00:00.000Z',
        mode: 'absolute',
      },
    });

    expect(api.serializeState()).toEqual(
      expect.objectContaining({
        spec: { format: 'hjson', value: '{ mark: bar }' },
        title: 'Updated title',
        time_range: {
          from: '2025-01-01T00:00:00.000Z',
          to: '2025-01-02T00:00:00.000Z',
          mode: 'absolute',
        },
      })
    );
  });

  it('gives stored panel filters an app state store so the filter editor can update them', async () => {
    const panelFilter: NonNullable<VegaByValueState['filters']>[number] = {
      type: 'condition',
      condition: { field: 'status', operator: 'is', value: 'active' },
    };
    const { api } = await buildEmbeddable({ filters: [panelFilter] });

    expect(api.filters$.getValue()).toEqual([
      expect.objectContaining({ $state: { store: FilterStateStore.APP_STATE } }),
    ]);

    api.applySerializedState({
      spec: { format: 'hjson', value: '{ mark: point }' },
      filters: [panelFilter],
    });

    expect(api.filters$.getValue()).toEqual([
      expect.objectContaining({ $state: { store: FilterStateStore.APP_STATE } }),
    ]);
    expect((api.serializeState() as VegaByValueState).filters).toEqual([panelFilter]);
  });

  it('supports JSON export and library transforms', async () => {
    const { api } = await buildEmbeddable();
    expect(api.supportsJsonExport).toBe(true);
    expect(apiHasLibraryTransforms(api)).toBe(true);
  });

  it('renders the Vega component from the resolved parser', async () => {
    const { api, Component: PanelComponent } = await buildEmbeddable();
    render(<PanelComponent />);

    await waitFor(() => expect(mockVegaVisComponentProps).toBeDefined());
    expect(mockVegaVisComponentProps?.visData).toBe(visData);
    expect(mockVegaVisComponentProps?.showWarnings).toBe(false);
    expect(mockVegaRequestHandler).toHaveBeenCalledWith(
      expect.objectContaining({
        visParams: { spec: '{ mark: point }' },
        timeRange: { from: 'now-15m', to: 'now', mode: 'relative' },
      })
    );
    expect(api.dataLoading$.getValue()).toBe(false);
  });

  it('narrows the inherited time range to an absolute time slider selection', async () => {
    const { Component: PanelComponent } = await buildEmbeddable();
    render(<PanelComponent />);

    await waitFor(() => expect(mockVegaRequestHandler).toHaveBeenCalledTimes(1));
    timeslice$.next([
      Date.parse('2025-01-01T00:00:00.000Z'),
      Date.parse('2025-01-02T00:00:00.000Z'),
    ]);

    await waitFor(() => {
      expect(mockVegaRequestHandler).toHaveBeenLastCalledWith(
        expect.objectContaining({
          timeRange: {
            from: '2025-01-01T00:00:00.000Z',
            to: '2025-01-02T00:00:00.000Z',
            mode: 'absolute',
          },
        })
      );
    });
  });

  it.each([
    ['edit', true],
    ['view', false],
    ['print', false],
  ] as const)('shows warnings in %s view mode: %s', async (viewMode, expected) => {
    viewMode$.next(viewMode);
    const { Component: PanelComponent } = await buildEmbeddable();
    render(<PanelComponent />);

    await waitFor(() => expect(mockVegaVisComponentProps).toBeDefined());
    expect(mockVegaVisComponentProps?.showWarnings).toBe(expected);
  });

  it('picks up the dashboard view mode on the next fetch, keeping visData in step', async () => {
    const { Component: PanelComponent } = await buildEmbeddable();
    render(<PanelComponent />);

    await waitFor(() => expect(mockVegaVisComponentProps?.showWarnings).toBe(false));
    const initialVisData = mockVegaVisComponentProps?.visData;

    // Entering edit mode alone does not refetch, so the mode is picked up by the next fetch.
    viewMode$.next('edit');
    const refetchedVisData = { isVegaLite: true, useMap: false } as unknown as VegaRenderDescriptor;
    mockVegaRequestHandler.mockResolvedValue(refetchedVisData);
    reload$.next();

    await waitFor(() => expect(mockVegaVisComponentProps?.showWarnings).toBe(true));
    // VegaVisComponent rebuilds its view when showWarnings changes but only draws when visData
    // changes, so a new showWarnings value must always arrive with a new visData identity.
    expect(mockVegaVisComponentProps?.visData).toBe(refetchedVisData);
    expect(mockVegaVisComponentProps?.visData).not.toBe(initialVisData);
  });

  it('rerenders with refreshed Dashboard query, filters, and time range and cancels superseded requests', async () => {
    const { api, Component: PanelComponent } = await buildEmbeddable();
    const view = render(<PanelComponent />);

    await waitFor(() => expect(mockVegaRequestHandler).toHaveBeenCalledTimes(1));
    expect(abortSignalFor(0).aborted).toBe(false);

    query$.next({ language: 'kuery', query: 'response: 200' });
    await waitFor(() => {
      expect(mockVegaRequestHandler).toHaveBeenLastCalledWith(
        expect.objectContaining({ query: [{ language: 'kuery', query: 'response: 200' }] })
      );
    });
    expect(abortSignalFor(0).aborted).toBe(true);

    filters$.next([{ meta: { alias: 'status filter' }, query: { match: { status: 200 } } }]);
    await waitFor(() => {
      expect(mockVegaRequestHandler).toHaveBeenLastCalledWith(
        expect.objectContaining({
          filters: [{ meta: { alias: 'status filter' }, query: { match: { status: 200 } } }],
        })
      );
    });

    timeRange$.next({ from: 'now-1h', to: 'now', mode: 'relative' });
    await waitFor(() => {
      expect(mockVegaRequestHandler).toHaveBeenLastCalledWith(
        expect.objectContaining({ timeRange: { from: 'now-1h', to: 'now', mode: 'relative' } })
      );
    });

    const lastCall = mockCreateVegaRequestHandler.mock.calls.length - 1;
    view.unmount();
    expect(abortSignalFor(lastCall).aborted).toBe(true);
    expect(api.rendered$.getValue()).toBe(false);
  });

  it('surfaces a failed request as a blocking error and completes the shared item', async () => {
    const error = new Error('index_not_found_exception');
    mockVegaRequestHandler.mockRejectedValue(error);
    const { api, Component: PanelComponent } = await buildEmbeddable();
    render(<PanelComponent />);

    await waitFor(() => expect(api.blockingError$.getValue()).toBe(error));
    expect(api.dataLoading$.getValue()).toBe(false);
    // Reporting waits on the shared item, so a panel that cannot render must still complete.
    expect(api.rendered$.getValue()).toBe(true);
    expect(mockVegaVisComponentProps).toBeUndefined();
  });

  it('cancels the in-flight request without surfacing an error', async () => {
    let rejectRequest: (error: Error) => void = () => {};
    mockVegaRequestHandler.mockImplementation(
      () =>
        new Promise((_resolve, reject) => {
          rejectRequest = reject;
        })
    );
    const { api, Component: PanelComponent } = await buildEmbeddable();
    render(<PanelComponent />);
    await waitFor(() => expect(mockVegaRequestHandler).toHaveBeenCalledTimes(1));

    api.cancelRequests(AbortReason.CANCELED);
    expect(abortSignalFor(0).reason).toBe(AbortReason.CANCELED);
    rejectRequest(new Error('Request aborted'));

    await waitFor(() => expect(api.dataLoading$.getValue()).toBe(false));
    expect(api.blockingError$.getValue()).toBeUndefined();
    expect(api.rendered$.getValue()).toBe(true);
  });

  it('renders partial results returned after a cancel', async () => {
    const partialVisData = { isVegaLite: true, useMap: false } as unknown as VegaRenderDescriptor;
    let resolveRequest: (data: VegaRenderDescriptor) => void = () => {};
    mockVegaRequestHandler.mockImplementation(
      () =>
        new Promise((resolve) => {
          resolveRequest = resolve;
        })
    );
    const { api, Component: PanelComponent } = await buildEmbeddable();
    render(<PanelComponent />);
    await waitFor(() => expect(mockVegaRequestHandler).toHaveBeenCalledTimes(1));

    api.cancelRequests(AbortReason.CANCELED);
    resolveRequest(partialVisData);

    await waitFor(() => expect(mockVegaVisComponentProps?.visData).toBe(partialVisData));
    expect(api.dataLoading$.getValue()).toBe(false);
  });

  it('drops partial results from a cancelled request once a newer fetch starts', async () => {
    const resolvers: Array<(data: VegaRenderDescriptor) => void> = [];
    mockVegaRequestHandler.mockImplementation(
      () => new Promise((resolve) => resolvers.push(resolve))
    );
    const { api, Component: PanelComponent } = await buildEmbeddable();
    render(<PanelComponent />);
    await waitFor(() => expect(mockVegaRequestHandler).toHaveBeenCalledTimes(1));

    api.cancelRequests(AbortReason.CANCELED);
    reload$.next();
    await waitFor(() => expect(mockVegaRequestHandler).toHaveBeenCalledTimes(2));
    resolvers[0]({ isVegaLite: false, useMap: false } as unknown as VegaRenderDescriptor);
    await new Promise((resolve) => setTimeout(resolve, 0));

    expect(mockVegaVisComponentProps).toBeUndefined();
    expect(api.dataLoading$.getValue()).toBe(true);

    resolvers[1](visData);
    await waitFor(() => expect(mockVegaVisComponentProps?.visData).toBe(visData));
    expect(api.dataLoading$.getValue()).toBe(false);
  });

  it('routes filter events through ON_APPLY_FILTER', async () => {
    const { api, Component: PanelComponent } = await buildEmbeddable();
    render(<PanelComponent />);

    await waitFor(() => expect(mockVegaVisComponentProps).toBeDefined());
    mockVegaVisComponentProps?.fireEvent({
      name: VEGA_EVENT_APPLY_FILTER,
      data: { filters: [{ meta: {}, query: { match_all: {} } }] },
    });

    expect(api.supportedTriggers()).toEqual([ON_APPLY_FILTER, ON_OPEN_PANEL_MENU]);
    expect(executeTriggerActions).toHaveBeenCalledWith(ON_APPLY_FILTER, {
      embeddable: api,
      filters: [{ meta: {}, query: { match_all: {} } }],
    });
  });

  it('ignores events that are not Vega filter events', async () => {
    const { Component: PanelComponent } = await buildEmbeddable();
    render(<PanelComponent />);

    await waitFor(() => expect(mockVegaVisComponentProps).toBeDefined());
    // Cast because the emitter is untyped JavaScript: the guard exists for exactly this case, which
    // the types alone cannot rule out.
    mockVegaVisComponentProps?.fireEvent({
      name: 'someOtherEvent',
      data: { filters: [] },
    } as unknown as VegaEvent);

    expect(executeTriggerActions).not.toHaveBeenCalled();
  });

  it('gives the flyout the focus targets to restore when it closes', async () => {
    const { api } = await buildEmbeddable();
    const returnFocus = jest.fn();

    await api.onEdit({ isNewPanel: true, returnFocus });
    expect(mockOpenVegaEditor).toHaveBeenCalledWith(
      expect.objectContaining({
        core: expect.anything(),
        parentApi,
        returnFocus,
        focusedPanelId: api.uuid,
        isNewPanel: true,
      })
    );
  });

  it('restores the original spec, query, and filters when editing is cancelled', async () => {
    const { api } = await buildEmbeddable();
    api.setQuery({ language: 'kuery', query: 'bytes > 1000' });
    api.setFilters([{ meta: { alias: 'panel filter' }, query: { match: { status: 200 } } }]);
    const content = (await api.getEditPanel?.({
      ariaLabelledBy: 'vegaEditorTitle',
    })) as React.ReactElement<{
      onRevert: () => void;
      onPreview: (spec: VegaByValueState['spec']) => void;
    }>;

    content.props.onPreview({ format: 'hjson', value: '{ mark: bar }' });
    api.setQuery({ language: 'kuery', query: 'bytes > 2000' });
    api.setFilters([{ meta: { alias: 'changed filter' }, query: { match: { status: 500 } } }]);

    expect((api.serializeState() as VegaByValueState).spec).toEqual({
      format: 'hjson',
      value: '{ mark: bar }',
    });
    content.props.onRevert();
    expect((api.serializeState() as VegaByValueState).spec).toEqual({
      format: 'hjson',
      value: '{ mark: point }',
    });
    expect(api.query$.getValue()).toEqual({ language: 'kuery', query: 'bytes > 1000' });
    expect(api.filters$.getValue()).toEqual([
      { meta: { alias: 'panel filter' }, query: { match: { status: 200 } } },
    ]);
    expect(jest.mocked(parentApi.removePanel)).not.toHaveBeenCalled();
  });

  it('removes the panel when editing is cancelled on a brand-new one', async () => {
    const { api } = await buildEmbeddable();
    const content = (await api.getEditPanel?.({
      ariaLabelledBy: 'vegaEditorTitle',
      isNewPanel: true,
    })) as React.ReactElement<{
      onRevert: () => void;
    }>;

    // A new panel has no spec worth reverting to, so cancelling drops it from the dashboard.
    content.props.onRevert();

    expect(jest.mocked(parentApi.removePanel)).toHaveBeenCalledWith(api.uuid);
  });

  it('gives the editor the default data view', async () => {
    const defaultDataView = { id: 'default-view' } as DataView;
    const dataViews = dataViewPluginMocks.createStartContract();
    dataViews.getDefault = jest.fn(async () => defaultDataView);
    setDataViews(dataViews);

    const { api } = await buildEmbeddable();
    const content = (await api.getEditPanel?.({
      ariaLabelledBy: 'vegaEditorTitle',
    })) as React.ReactElement<{ defaultDataView?: DataView }>;

    expect(content.props.defaultDataView).toBe(defaultDataView);
  });

  it('keeps the edited spec when saving', async () => {
    const { api } = await buildEmbeddable();
    const content = (await api.getEditPanel?.({
      ariaLabelledBy: 'vegaEditorTitle',
    })) as React.ReactElement<{
      onSave: (spec: VegaByValueState['spec']) => void;
    }>;

    content.props.onSave({ format: 'hjson', value: '{ mark: bar }' });

    expect((api.serializeState() as VegaByValueState).spec).toEqual({
      format: 'hjson',
      value: '{ mark: bar }',
    });
  });

  it('should set approximationApplied$ on fetch', async () => {
    mockVegaRequestHandler.mockResolvedValue({ ...visData, approximationApplied: true });
    const { api, Component: PanelComponent } = await buildEmbeddable();
    render(<PanelComponent />);

    await waitFor(() => expect(mockVegaRequestHandler).toHaveBeenCalledTimes(1));
    expect(api.approximationApplied$.getValue()).toBe(true);
  });

  it('forwards parent esqlVariables into the request handler and refetches on change', async () => {
    const variables = [{ key: 'fizzbuzz', value: 'ios', type: ESQLVariableType.VALUES }];
    esqlVariables$.next(variables);
    const { Component: PanelComponent } = await buildEmbeddable();
    render(<PanelComponent />);

    await waitFor(() => {
      expect(mockVegaRequestHandler).toHaveBeenCalledWith(
        expect.objectContaining({ esqlVariables: variables })
      );
    });

    const updated = [{ key: 'fizzbuzz', value: 'osx', type: ESQLVariableType.VALUES }];
    esqlVariables$.next(updated);

    await waitFor(() => {
      expect(mockVegaRequestHandler).toHaveBeenLastCalledWith(
        expect.objectContaining({ esqlVariables: updated })
      );
    });
  });

  it('merges a panel query and filters into the request without changing esql$', async () => {
    const esql = 'FROM logs-* | WHERE machine.os.keyword == ?fizzbuzz';
    const panelFilter = { meta: { alias: 'panel filter' }, query: { match: { status: 200 } } };
    const { api, Component: PanelComponent } = await buildEmbeddable();
    render(<PanelComponent />);

    api.applySerializedState({
      spec: {
        format: 'hjson',
        value: `{ data: { url: { "%type%": "esql", "%context%": true, query: "${esql}" } } }`,
      },
      title: 'Initial title',
    });
    await waitFor(() => expect(mockVegaRequestHandler).toHaveBeenCalled());

    query$.next({ language: 'kuery', query: 'response: 200' });
    filters$.next([{ meta: { alias: 'dashboard filter' }, query: { match: { host: 'a' } } }]);
    api.setQuery({ language: 'kuery', query: 'bytes > 1000' });
    api.setFilters([panelFilter]);

    await waitFor(() => {
      expect(mockVegaRequestHandler).toHaveBeenLastCalledWith(
        expect.objectContaining({
          query: [
            { language: 'kuery', query: 'response: 200' },
            { language: 'kuery', query: 'bytes > 1000' },
          ],
          filters: [
            { meta: { alias: 'dashboard filter' }, query: { match: { host: 'a' } } },
            panelFilter,
          ],
        })
      );
    });
    expect(api.esql$.getValue()).toEqual([{ esql }]);
    expect(api).toEqual(
      expect.objectContaining({
        setTimeRange: expect.any(Function),
        setFilters: expect.any(Function),
        setQuery: expect.any(Function),
      })
    );
    expect(api.serializeState()).toEqual(
      expect.objectContaining({
        query: { language: 'kql', expression: 'bytes > 1000' },
        filters: expect.any(Array),
      })
    );
  });

  it('publishes ES|QL queries via esql$ for a single-source spec', async () => {
    const query = 'FROM logs-* | WHERE machine.os.keyword == ?fizzbuzz';
    const { api } = await buildEmbeddable();

    api.applySerializedState({
      spec: {
        format: 'hjson',
        value: `{ data: { url: { "%type%": "esql", query: "${query}" } } }`,
      },
      title: 'Initial title',
    });

    expect(api.esql$.getValue()).toEqual([{ esql: query }]);
    expect(apiPublishesEsql(api)).toBe(true);
  });

  it('publishes an empty esql$ for non-ES|QL specs', async () => {
    const { api } = await buildEmbeddable();

    expect(api.esql$.getValue()).toEqual([]);
    expect(apiPublishesEsql(api)).toBe(true);
  });

  it('updates esql$ when the spec changes without waiting for a fetch', async () => {
    mockVegaRequestHandler.mockImplementation(() => new Promise(() => {}));
    const { api } = await buildEmbeddable();

    api.applySerializedState({
      spec: {
        format: 'hjson',
        value: `{ data: { url: { "%type%": "esql", query: "FROM logs-* | WHERE machine.os.keyword == ?fizzbuzz" } } }`,
      },
      title: 'Initial title',
    });
    expect(getESQLQueryVariables(api.esql$.getValue()[0].esql)).toContain('fizzbuzz');

    api.applySerializedState({
      spec: {
        format: 'hjson',
        value: `{ data: { url: { "%type%": "esql", query: "FROM logs-* | WHERE color.keyword == ?color" } } }`,
      },
      title: 'Initial title',
    });
    expect(getESQLQueryVariables(api.esql$.getValue()[0].esql)).toEqual(['color']);
    expect(getESQLQueryVariables(api.esql$.getValue()[0].esql)).not.toContain('fizzbuzz');
  });

  describe('by reference', () => {
    const libraryFilter = {
      type: 'condition' as const,
      condition: { field: 'geo.dest', operator: 'is' as const, value: 'US' },
    };
    const panelFilter = {
      type: 'condition' as const,
      condition: { field: 'extension', operator: 'is' as const, value: 'css' },
    };
    const libraryItem = {
      title: 'Library title',
      description: 'Library description',
      spec: { format: 'hjson' as const, value: '{ mark: bar }' },
      query: { language: 'kql' as const, expression: 'bytes > 1000' },
      filters: [libraryFilter],
    };

    const buildByReference = (initialState: Partial<VegaByReferenceState> = {}) => {
      coreStart.http.get.mockResolvedValue({ id: 'library-item', data: libraryItem, meta: {} });
      return buildEmbeddable({
        initialState: { ref_id: 'library-item', ...initialState },
      });
    };

    it('renders the library item with the dashboard and library query and filters', async () => {
      const { api } = await buildByReference();

      expect(coreStart.http.get).toHaveBeenCalledWith('/api/vega/library-item', expect.any(Object));
      expect(api.defaultTitle$?.getValue()).toBe('Library title');
      await waitFor(() =>
        expect(mockVegaRequestHandler).toHaveBeenCalledWith(
          expect.objectContaining({
            query: [
              { language: 'kuery', query: '' },
              { language: 'kuery', query: 'bytes > 1000' },
            ],
            filters: [expect.objectContaining({ query: { match_phrase: { 'geo.dest': 'US' } } })],
            visParams: { spec: '{ mark: bar }' },
          })
        )
      );
      // The library item owns the spec, query and filters, so none are published or serialized.
      expect(api.query$.getValue()).toBeUndefined();
      expect(api.filters$.getValue()).toBeUndefined();
      expect(api.serializeState()).toEqual(expect.objectContaining({ ref_id: 'library-item' }));
      expect(api.serializeState()).not.toHaveProperty('spec');
      expect(api.serializeState()).not.toHaveProperty('query');
      expect(api.serializeState()).not.toHaveProperty('filters');
    });

    it('fails to build when the library item is missing', async () => {
      coreStart.http.get.mockRejectedValue({ response: { status: 404 } });

      await expect(buildEmbeddable({ initialState: { ref_id: 'missing' } })).rejects.toThrow(
        SavedObjectNotFound
      );
    });

    it('moves the spec, query and filters to a new library item', async () => {
      coreStart.http.post.mockResolvedValue({ id: 'new-item' });
      const query = { language: 'kql' as const, expression: 'response : 404' };
      const { api } = await buildEmbeddable({
        initialState: { spec: libraryItem.spec, query, filters: [panelFilter], title: 'Panel' },
      });

      expect(await api.canLinkToLibrary?.()).toBe(true);
      expect(await api.saveToLibrary?.('New item')).toBe('new-item');
      const [path, { body }] = coreStart.http.post.mock.calls[0] as unknown as [
        string,
        { body: string },
      ];
      expect(path).toBe('/api/vega');
      expect(JSON.parse(body)).toEqual({
        title: 'New item',
        spec: libraryItem.spec,
        query,
        filters: [panelFilter],
      });
      const byReferenceState = api.getSerializedStateByReference?.('new-item');
      expect(byReferenceState).toEqual(
        expect.objectContaining({ title: 'Panel', ref_id: 'new-item' })
      );
      expect(byReferenceState).not.toHaveProperty('query');
      expect(byReferenceState).not.toHaveProperty('filters');
    });

    it('copies the library item spec, query and filters when unlinked', async () => {
      const { api } = await buildByReference({ title: 'Panel' });

      expect(await api.canUnlinkFromLibrary?.()).toBe(true);
      expect(api.getSerializedStateByValue?.()).toEqual(
        expect.objectContaining({
          title: 'Panel',
          spec: libraryItem.spec,
          query: libraryItem.query,
          filters: [libraryFilter],
        })
      );
    });

    it('edits the library item and reloads it', async () => {
      const { api } = await buildByReference();
      const updatedSpec = { format: 'hjson' as const, value: '{ mark: line }' };
      coreStart.http.get.mockResolvedValue({
        id: 'library-item',
        data: { ...libraryItem, title: 'Updated title', spec: updatedSpec },
        meta: {},
      });

      await api.onEdit();

      expect(mockOpenVegaLibraryEditor).toHaveBeenCalledWith(
        expect.objectContaining({ id: 'library-item' })
      );
      expect(mockOpenVegaEditor).not.toHaveBeenCalled();
      expect(api.defaultTitle$?.getValue()).toBe('Updated title');
      await waitFor(() =>
        expect(mockVegaRequestHandler).toHaveBeenLastCalledWith(
          expect.objectContaining({ visParams: { spec: '{ mark: line }' } })
        )
      );
    });

    it('previews a query change right away with one fetch, without parsing the spec again', async () => {
      const { api } = await buildByReference();
      await waitFor(() => expect(mockVegaRequestHandler).toHaveBeenCalledTimes(1));
      let fetchStarts = 0;
      let specParses = 0;
      const subscriptions = [
        api.dataLoading$.pipe(skip(1)).subscribe((loading) => {
          if (loading) fetchStarts++;
        }),
        api.esql$.pipe(skip(1)).subscribe(() => specParses++),
      ];
      mockOpenVegaLibraryEditor.mockImplementationOnce(async ({ panel }) => {
        panel?.onPreview({
          spec: libraryItem.spec,
          query: { language: 'kql', expression: 'bytes > 10' },
          filters: libraryItem.filters,
        });
        await waitFor(() =>
          expect(mockVegaRequestHandler).toHaveBeenLastCalledWith(
            expect.objectContaining({
              visParams: { spec: '{ mark: bar }' },
              query: expect.arrayContaining([expect.objectContaining({ query: 'bytes > 10' })]),
            })
          )
        );
        expect(fetchStarts).toBe(1);
        expect(specParses).toBe(0);
        return undefined;
      });

      await api.onEdit();
      subscriptions.forEach((subscription) => subscription.unsubscribe());
    });

    it('previews library item edits in the panel and reverts them when not saved', async () => {
      const { api } = await buildByReference();
      const previewedSpec = { format: 'hjson' as const, value: '{ mark: area }' };
      mockOpenVegaLibraryEditor.mockImplementationOnce(async ({ panel }) => {
        expect(panel?.uuid).toBe(api.uuid);
        panel?.onPreview({
          spec: previewedSpec,
          query: { language: 'kql', expression: 'bytes > 10' },
        });
        await waitFor(() =>
          expect(mockVegaRequestHandler).toHaveBeenLastCalledWith(
            expect.objectContaining({
              visParams: { spec: '{ mark: area }' },
              query: expect.arrayContaining([expect.objectContaining({ query: 'bytes > 10' })]),
            })
          )
        );
        return undefined;
      });

      await api.onEdit();

      await waitFor(() =>
        expect(mockVegaRequestHandler).toHaveBeenLastCalledWith(
          expect.objectContaining({ visParams: { spec: libraryItem.spec.value } })
        )
      );
    });
  });

  describe('legacy reference', () => {
    const legacyFilter = {
      type: 'condition' as const,
      condition: { field: 'geo.dest', operator: 'is' as const, value: 'US' },
    };
    const legacyContent = {
      title: 'Legacy title',
      description: 'Legacy description',
      spec: { format: 'hjson' as const, value: '{ mark: bar }' },
      query: { language: 'kql' as const, expression: 'bytes > 1000' },
      filters: [legacyFilter],
    };

    const buildByLegacyReference = (initialState: Partial<VegaLegacyReferenceState> = {}) => {
      coreStart.http.get.mockResolvedValue(legacyContent);
      return buildEmbeddable({
        initialState: { legacy_ref_id: 'legacy-vis', ...initialState },
      });
    };

    it('renders the legacy Vega visualization with the dashboard and legacy query and filters', async () => {
      const { api } = await buildByLegacyReference();

      expect(coreStart.http.get).toHaveBeenCalledWith(
        '/internal/vega/legacy_visualization/legacy-vis',
        expect.objectContaining({ version: '1' })
      );
      expect(api.defaultTitle$?.getValue()).toBe('Legacy title');
      expect(api.defaultDescription$?.getValue()).toBe('Legacy description');
      await waitFor(() =>
        expect(mockVegaRequestHandler).toHaveBeenCalledWith(
          expect.objectContaining({
            query: [
              { language: 'kuery', query: '' },
              { language: 'kuery', query: 'bytes > 1000' },
            ],
            filters: [expect.objectContaining({ query: { match_phrase: { 'geo.dest': 'US' } } })],
            visParams: { spec: '{ mark: bar }' },
          })
        )
      );
      // The legacy Vega visualization owns the spec, query and filters, like a library item.
      expect(api.query$.getValue()).toBeUndefined();
      expect(api.filters$.getValue()).toBeUndefined();
      const serializedState = api.serializeState();
      expect(serializedState).toEqual(expect.objectContaining({ legacy_ref_id: 'legacy-vis' }));
      expect(serializedState).not.toHaveProperty('ref_id');
      expect(serializedState).not.toHaveProperty('spec');
      expect(serializedState).not.toHaveProperty('query');
      expect(serializedState).not.toHaveProperty('filters');
    });

    it("keeps the legacy panel's uiState when serialized", async () => {
      const uiState = { vis: { legendOpen: false } };
      const { api } = await buildByLegacyReference({ legacy_ui_state: uiState });

      expect(api.serializeState()).toEqual(
        expect.objectContaining({ legacy_ref_id: 'legacy-vis', legacy_ui_state: uiState })
      );
    });

    it('fails to build when the legacy Vega visualization is missing', async () => {
      coreStart.http.get.mockRejectedValue({ response: { status: 404 } });

      await expect(buildEmbeddable({ initialState: { legacy_ref_id: 'missing' } })).rejects.toThrow(
        SavedObjectNotFound
      );
    });

    it('fails to build with the route error when the legacy Vega visualization has no spec', async () => {
      coreStart.http.get.mockRejectedValue({
        response: { status: 400 },
        body: { message: 'Legacy Vega visualization [no-spec] has no spec' },
      });

      await expect(buildEmbeddable({ initialState: { legacy_ref_id: 'no-spec' } })).rejects.toThrow(
        'Legacy Vega visualization [no-spec] has no spec'
      );
    });

    it('becomes a by-value panel with the legacy spec, query and filters when unlinked', async () => {
      const timeRange = { from: 'now-7d', to: 'now' };
      const { api } = await buildByLegacyReference({
        title: 'Panel',
        hide_title: true,
        time_range: timeRange,
      });

      expect(await api.canLinkToLibrary?.()).toBe(false);
      expect(await api.canUnlinkFromLibrary?.()).toBe(true);
      const byValueState = api.getSerializedStateByValue?.();
      expect(byValueState).toEqual(
        expect.objectContaining({
          title: 'Panel',
          hide_title: true,
          time_range: timeRange,
          spec: legacyContent.spec,
          query: legacyContent.query,
          filters: [legacyFilter],
        })
      );
      expect(byValueState).not.toHaveProperty('legacy_ref_id');
    });

    it('edits the legacy Vega visualization in the Vega editor', async () => {
      const { api } = await buildByLegacyReference();

      await api.onEdit();

      expect(mockOpenVegaLibraryEditor).toHaveBeenCalledWith(
        expect.objectContaining({
          legacyId: 'legacy-vis',
          panel: expect.objectContaining({ parentApi, uuid: api.uuid }),
        })
      );
      expect(mockOpenVegaLibraryEditor.mock.lastCall?.[0]).not.toHaveProperty('id');
      expect(mockOpenVegaEditor).not.toHaveBeenCalled();
    });

    it('links the panel to the library item that Save as new created, keeping the panel fields', async () => {
      const timeRange = { from: 'now-7d', to: 'now' };
      const drilldowns = [
        {
          label: 'Go to discover',
          trigger: 'on_apply_filter',
          type: 'discover_drilldown',
          use_filters: true,
          use_time_range: true,
        },
      ];
      const { api } = await buildByLegacyReference({
        title: 'Panel',
        description: 'Panel description',
        hide_title: true,
        time_range: timeRange,
        drilldowns,
      });
      mockOpenVegaLibraryEditor.mockResolvedValueOnce({
        id: 'new-item',
        data: { ...legacyContent, title: 'Renamed' },
      });

      await api.onEdit();

      expect(parentApi.replacePanel).toHaveBeenCalledTimes(1);
      const [uuid, { panelType, serializedState }] = jest.mocked(parentApi.replacePanel).mock
        .calls[0] as [string, { panelType: string; serializedState: object }];
      expect(uuid).toBe(api.uuid);
      expect(panelType).toBe(VEGA_EMBEDDABLE_TYPE);
      expect(serializedState).toEqual(
        expect.objectContaining({
          title: 'Panel',
          description: 'Panel description',
          hide_title: true,
          time_range: timeRange,
          drilldowns,
          ref_id: 'new-item',
        })
      );
      expect(serializedState).not.toHaveProperty('legacy_ref_id');
      expect(serializedState).not.toHaveProperty('spec');
    });

    it('returns focus after Save as new links the panel to the new library item', async () => {
      const { api } = await buildByLegacyReference();
      mockOpenVegaLibraryEditor.mockResolvedValueOnce({ id: 'new-item', data: legacyContent });
      const returnFocus = jest.fn();

      await api.onEdit({ returnFocus });

      expect(parentApi.replacePanel).toHaveBeenCalledTimes(1);
      expect(returnFocus).toHaveBeenCalledTimes(1);
    });

    it('stays legacy-referencing and shows the saved content after Save', async () => {
      const timeRange = { from: 'now-7d', to: 'now' };
      const { api } = await buildByLegacyReference({ title: 'Panel', time_range: timeRange });
      const savedContent = {
        ...legacyContent,
        title: 'Saved title',
        spec: { format: 'hjson' as const, value: '{ mark: line }' },
      };
      // Save writes the legacy Vega visualization, which then reads back as the saved content.
      mockOpenVegaLibraryEditor.mockImplementationOnce(async () => {
        coreStart.http.get.mockResolvedValue(savedContent);
        return undefined;
      });

      await api.onEdit();

      expect(parentApi.replacePanel).not.toHaveBeenCalled();
      expect(coreStart.http.get).toHaveBeenLastCalledWith(
        '/internal/vega/legacy_visualization/legacy-vis',
        expect.objectContaining({ version: '1' })
      );
      expect(api.defaultTitle$?.getValue()).toBe('Saved title');
      await waitFor(() =>
        expect(mockVegaRequestHandler).toHaveBeenLastCalledWith(
          expect.objectContaining({ visParams: { spec: '{ mark: line }' } })
        )
      );
      const serializedState = api.serializeState();
      expect(serializedState).toEqual(
        expect.objectContaining({
          legacy_ref_id: 'legacy-vis',
          title: 'Panel',
          time_range: timeRange,
        })
      );
      expect(serializedState).not.toHaveProperty('ref_id');
      expect(serializedState).not.toHaveProperty('spec');
    });

    it('keeps the panel and reverts the preview when the editor closes without saving', async () => {
      const { api } = await buildByLegacyReference();
      mockOpenVegaLibraryEditor.mockImplementationOnce(async ({ panel }) => {
        panel?.onPreview({ spec: { format: 'hjson', value: '{ mark: area }' } });
        await waitFor(() =>
          expect(mockVegaRequestHandler).toHaveBeenLastCalledWith(
            expect.objectContaining({ visParams: { spec: '{ mark: area }' } })
          )
        );
        return undefined;
      });

      await api.onEdit();

      expect(parentApi.replacePanel).not.toHaveBeenCalled();
      expect(api.serializeState()).toEqual(
        expect.objectContaining({ legacy_ref_id: 'legacy-vis' })
      );
      await waitFor(() =>
        expect(mockVegaRequestHandler).toHaveBeenLastCalledWith(
          expect.objectContaining({ visParams: { spec: legacyContent.spec.value } })
        )
      );
    });
  });
});

describe('vega panel to save', () => {
  const factory = vegaEmbeddableFactory(coreMock.createStart(), {
    uiActions: { executeTriggerActions: jest.fn() },
    SearchBar: (() => null) as VegaPluginStartDependencies['unifiedSearch']['ui']['SearchBar'],
    visualizationDependencies: {
      core: coreMock.createSetup(),
      plugins: { data: dataPluginMock.createSetupContract() },
      getServiceSettings: jest.fn(),
    },
    libraryEditorDependencies: {} as VegaPluginStartDependencies,
  });
  const panelSettings = {
    title: 'Panel title',
    description: 'Panel description',
    hide_title: true,
    time_range: { from: 'now-7d', to: 'now' },
    drilldowns: [
      {
        label: 'Go to discover',
        trigger: 'on_apply_filter',
        type: 'discover_drilldown',
        use_filters: true,
        use_time_range: true,
      },
    ],
  };

  it('stores a legacy-referencing panel as the by-reference legacy visualization panel', () => {
    const uiState = { vis: { legendOpen: false } };
    expect(
      factory.getPanelToSave?.({
        legacy_ref_id: 'legacy-vis',
        legacy_ui_state: uiState,
        ...panelSettings,
      })
    ).toEqual({
      type: 'legacy_vis',
      config: { savedObjectId: 'legacy-vis', uiState, ...panelSettings },
    });
  });

  it('stores other vega panels unchanged', () => {
    expect(factory.getPanelToSave?.({ ref_id: 'library-item', title: 'Linked' })).toBeUndefined();
    expect(
      factory.getPanelToSave?.({ spec: { format: 'hjson', value: '{}' }, title: 'By value' })
    ).toBeUndefined();
  });
});
