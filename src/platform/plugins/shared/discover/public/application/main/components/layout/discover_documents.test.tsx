/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import React from 'react';
import { act, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { of } from 'rxjs';
import type { LicensingPluginStart } from '@kbn/licensing-plugin/public';
import { renderWithI18n } from '@kbn/test-jest-helpers';
import { createDiscoverServicesMock } from '../../../../__mocks__/services';
import { FetchStatus } from '../../../types';
import { DiscoverDocuments, onResize } from './discover_documents';
import * as histogramComparisonState from './histogram_comparison/use_histogram_comparison_state';
import {
  dataViewMock,
  dataViewMockWithTimeField,
  esHitsMock,
} from '@kbn/discover-utils/src/__mocks__';
import { buildDataTableRecord } from '@kbn/discover-utils';
import type { EsHitRecord } from '@kbn/discover-utils/types';
import type { InternalStateMockToolkit } from '../../../../__mocks__/discover_state.mock';
import { getDiscoverInternalStateMock } from '../../../../__mocks__/discover_state.mock';
import { DEFAULT_EXPANDED_DOC_OWNER, internalStateActions } from '../../state_management/redux';
import { DiscoverToolkitTestProvider } from '../../../../__mocks__/test_provider';
import type { DiscoverServices } from '../../../../build_services';
import type { AggregateQuery } from '@kbn/es-query';
import { createMockEsqlSource } from '@kbn/data-source/src/__mocks__/esql_source.mock';
import { createEsqlDataSource } from '../../../../../common/data_sources';
import { createContextAwarenessMocks } from '../../../../context_awareness/__mocks__';
import type { CellRenderersExtensionParams } from '../../../../context_awareness/types';
import { DiscoverGrid } from '../../../../components/discover_grid';
import { DiscoverGridFlyout } from '../../../../components/discover_grid_flyout';
import type { RenderViewModeToggle } from '../../../../components/view_mode_toggle';

jest.mock('../../../../components/discover_grid', () => ({
  ...jest.requireActual('../../../../components/discover_grid'),
  DiscoverGrid: jest.fn(),
}));

jest.mock('../../../../components/discover_grid_flyout', () => ({
  ...jest.requireActual('../../../../components/discover_grid_flyout'),
  DiscoverGridFlyout: jest.fn(),
}));

const discoverGridMock = jest.mocked(DiscoverGrid);
const singleEsHit = esHitsMock.slice(0, 1);

const setup = async ({ services }: { services?: DiscoverServices } = {}) => {
  const toolkit = getDiscoverInternalStateMock({ services });

  await toolkit.initializeTabs();
  await toolkit.initializeSingleTab({
    tabId: toolkit.getCurrentTab().id,
    skipWaitForDataFetching: true,
  });

  return { toolkit };
};

async function mountComponent({
  fetchStatus,
  hits,
  toolkit,
  isEsqlMode,
  dataView = dataViewMock,
  isChartAvailable,
  isHistogramComparisonAvailable,
  error,
  query,
}: {
  fetchStatus: FetchStatus;
  hits: EsHitRecord[];
  toolkit?: InternalStateMockToolkit;
  isEsqlMode?: boolean;
  dataView?: typeof dataViewMock;
  isChartAvailable?: boolean;
  isHistogramComparisonAvailable?: boolean;
  error?: Error;
  query?: AggregateQuery;
}) {
  if (!toolkit) {
    ({ toolkit } = await setup());
  }

  if (isEsqlMode) {
    toolkit.internalState.dispatch(
      internalStateActions.updateAppState({
        tabId: toolkit.getCurrentTab().id,
        appState: {
          dataSource: createEsqlDataSource(),
          query: { esql: 'from *' },
        },
      })
    );
  }

  const testDocuments = {
    fetchStatus,
    error,
    query,
    result: hits.map((hit) => buildDataTableRecord(hit, dataViewMock)),
    ...(isEsqlMode
      ? {
          dataSource: createMockEsqlSource(
            [],
            [{ id: 'message', name: 'message', meta: { type: 'string' as const } }]
          ),
        }
      : {}),
  };

  const dataStateContainer = toolkit.getCurrentTabDataStateContainer();

  dataStateContainer.data$.documents$.next(testDocuments);

  // Prevent any further updates to documents$ from clearing test data
  dataStateContainer.data$.documents$.next = jest.fn();

  const props = {
    renderViewModeToggle: jest.fn<
      ReturnType<RenderViewModeToggle>,
      Parameters<RenderViewModeToggle>
    >(() => <div data-test-subj="viewModeToggle">test</div>),
    dataView,
    onAddFilter: jest.fn(),
    onFieldEdited: jest.fn(),
    isChartAvailable,
    isHistogramComparisonAvailable,
  };

  return renderWithI18n(
    <DiscoverToolkitTestProvider toolkit={toolkit}>
      <DiscoverDocuments {...props} />
    </DiscoverToolkitTestProvider>
  );
}

describe('Discover documents layout', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    const discoverGrid = jest.requireActual('../../../../components/discover_grid');
    const discoverGridFlyout = jest.requireActual('../../../../components/discover_grid_flyout');
    jest
      .mocked(DiscoverGrid)
      .mockImplementation((props) => React.createElement(discoverGrid.DiscoverGrid, props));
    jest
      .mocked(DiscoverGridFlyout)
      .mockImplementation((props) =>
        React.createElement(discoverGridFlyout.DiscoverGridFlyout, props)
      );
  });

  test('render loading when loading and no documents', async () => {
    await mountComponent({ fetchStatus: FetchStatus.LOADING, hits: [] });
    expect(screen.getByText('Loading documents')).toBeVisible();
    expect(screen.queryByTestId('discoverDocumentsTable')).not.toBeInTheDocument();
  });

  test('render the error instead of the documents when fetching them failed', async () => {
    await mountComponent({
      fetchStatus: FetchStatus.ERROR,
      hits: [],
      isEsqlMode: true,
      error: new Error('This query failed'),
    });
    expect(screen.getByText('This query failed')).toBeVisible();
    expect(screen.queryByTestId('discoverDocumentsTable')).not.toBeInTheDocument();
  });

  test('offers to explain the ES|QL error with AI when the documents failed to load', async () => {
    const services = createDiscoverServicesMock();
    services.licensing = {
      license$: of({ isActive: true, hasAtLeast: () => true }),
    } as unknown as LicensingPluginStart;
    const { toolkit } = await setup({ services });

    await mountComponent({
      fetchStatus: FetchStatus.ERROR,
      hits: [],
      toolkit,
      isEsqlMode: true,
      error: new Error('This query failed'),
      // the failed query is still the active one
      query: { esql: 'from *' },
    });

    expect(await screen.findByTestId('discoverErrorExplainButton')).toBeInTheDocument();
    expect(screen.queryByTestId('discoverDocumentsTable')).not.toBeInTheDocument();
  });

  test('does not offer to explain the error of a query which is not the active one anymore', async () => {
    const services = createDiscoverServicesMock();
    services.licensing = {
      license$: of({ isActive: true, hasAtLeast: () => true }),
    } as unknown as LicensingPluginStart;
    const { toolkit } = await setup({ services });

    await mountComponent({
      fetchStatus: FetchStatus.ERROR,
      hits: [],
      toolkit,
      isEsqlMode: true,
      error: new Error('This query failed'),
      query: { esql: 'from previous' },
    });

    expect(screen.getByText('This query failed')).toBeVisible();
    expect(screen.queryByTestId('discoverErrorExplainButton')).not.toBeInTheDocument();
  });

  test('render complete when loading but documents were already fetched', async () => {
    await mountComponent({ fetchStatus: FetchStatus.LOADING, hits: singleEsHit });
    expect(screen.queryByText('Loading documents')).not.toBeInTheDocument();
    expect(screen.getByTestId('discoverDocumentsTable')).toBeVisible();
  });

  test('render complete', async () => {
    await mountComponent({ fetchStatus: FetchStatus.COMPLETE, hits: esHitsMock });
    expect(screen.queryByText('Loading documents')).not.toBeInTheDocument();
    expect(screen.getByTestId('discoverDocumentsTable')).toBeVisible();
    expect(screen.getByTestId('unifiedDataTableToolbar')).toBeVisible();
    expect(screen.getByTestId('unifiedDataTableToolbarBottom')).toBeVisible();
    expect(screen.getByTestId('viewModeToggle')).toBeVisible();
  });

  test('ES|QL: render complete when partial and documents were already fetched', async () => {
    await mountComponent({
      fetchStatus: FetchStatus.PARTIAL,
      hits: singleEsHit,
      isEsqlMode: true,
    });
    expect(screen.queryByText('Loading documents')).not.toBeInTheDocument();
    expect(screen.getByTestId('discoverDocumentsTable')).toBeVisible();
  });

  test('ES|QL: render loading when partial and no documents', async () => {
    await mountComponent({
      fetchStatus: FetchStatus.PARTIAL,
      hits: [],
      isEsqlMode: true,
    });
    expect(screen.getByText('Loading documents')).toBeVisible();
    expect(screen.queryByTestId('discoverDocumentsTable')).not.toBeInTheDocument();
  });

  test('ES|QL: should not show sample size control', async () => {
    await mountComponent({
      fetchStatus: FetchStatus.COMPLETE,
      hits: esHitsMock,
      isEsqlMode: true,
    });

    await userEvent.click(screen.getByTestId('dataGridDisplaySelectorButton'));

    await waitFor(() => {
      expect(screen.queryByTestId('unifiedDataTableSampleSizeInput')).not.toBeInTheDocument();
    });
  });

  test('should show sample size control when not in ES|QL mode', async () => {
    await mountComponent({
      fetchStatus: FetchStatus.COMPLETE,
      hits: esHitsMock,
      isEsqlMode: false,
    });

    await userEvent.click(screen.getByTestId('dataGridDisplaySelectorButton'));

    await waitFor(() => {
      expect(screen.getAllByTestId('unifiedDataTableSampleSizeInput').length).toBeGreaterThan(0);
    });
  });

  test('should set rounded width to state on resize column', async () => {
    const { toolkit } = await setup();

    toolkit.internalState.dispatch(
      internalStateActions.updateAppState({
        tabId: toolkit.getCurrentTab().id,
        appState: {
          grid: { columns: { timestamp: { width: 173 }, someField: { width: 197 } } },
        },
      })
    );

    onResize(
      {
        columnId: 'someField',
        width: 205.5435345534,
      },
      toolkit.getCurrentTab().appState.grid,
      (grid) => {
        toolkit.internalState.dispatch(
          internalStateActions.updateAppState({
            tabId: toolkit.getCurrentTab().id,
            appState: { grid },
          })
        );
      }
    );

    expect(toolkit.getCurrentTab().appState.grid?.columns?.someField.width).toEqual(206);
  });

  describe('external doc view', () => {
    beforeEach(() => {
      jest
        .mocked(DiscoverGrid)
        .mockImplementation((props) => (
          <div data-test-subj="discoverGridMock">{props.expandedDoc?.id ?? 'no-expanded-doc'}</div>
        ));
      jest
        .mocked(DiscoverGridFlyout)
        .mockImplementation((props) => (
          <div data-test-subj="discoverGridFlyoutMock">{props.hit?.id ?? 'no-expanded-doc'}</div>
        ));
    });

    it('passes expanded doc state and metadata callback to the main grid when it owns the flyout', async () => {
      const { toolkit } = await setup();
      const tabId = toolkit.getCurrentTab().id;
      const expandedDoc = buildDataTableRecord(esHitsMock[0], dataViewMock);

      toolkit.internalState.dispatch(
        internalStateActions.setExpandedDoc({
          tabId,
          expandedDoc,
        })
      );

      await mountComponent({
        fetchStatus: FetchStatus.COMPLETE,
        hits: esHitsMock,
        toolkit,
      });

      const discoverGridProps = discoverGridMock.mock.lastCall?.[0]!;

      expect(discoverGridProps.renderDocumentView).toBe('external');
      expect(discoverGridProps.expandedDoc).toEqual(expandedDoc);
      expect(discoverGridProps.setRenderDocumentViewMeta).toEqual(expect.any(Function));
      expect(toolkit.getCurrentTab().expandedDocOwner).toBe(DEFAULT_EXPANDED_DOC_OWNER);
    });

    it('hides expanded state from the main grid and preserves the active owner when another grid owns the flyout', async () => {
      const { toolkit } = await setup();
      const tabId = toolkit.getCurrentTab().id;
      const expandedDoc = buildDataTableRecord(esHitsMock[0], dataViewMock);
      const nextExpandedDoc = buildDataTableRecord(esHitsMock[1], dataViewMock);

      toolkit.internalState.dispatch(
        internalStateActions.setExpandedDoc({
          tabId,
          expandedDoc,
          expandedDocOwner: 'nested-grid',
        })
      );

      toolkit.internalState.dispatch(
        internalStateActions.setRenderDocumentViewMeta({
          tabId,
          renderDocumentViewMeta: {
            displayedRows: [expandedDoc, nextExpandedDoc],
            displayedColumns: ['bytes'],
          },
        })
      );

      toolkit.runtimeStateManager.tabs.byId[tabId].cascadedLeafDataSource$.next(
        createMockEsqlSource([{ name: 'bytes', type: 'number', source: 'index' }])
      );

      await mountComponent({
        fetchStatus: FetchStatus.COMPLETE,
        hits: esHitsMock,
        toolkit,
      });

      const discoverGridProps = discoverGridMock.mock.lastCall?.[0]!;
      expect(discoverGridProps.expandedDoc).toBeUndefined();

      const unrelatedRenderDocumentViewMeta = {
        displayedRows: [nextExpandedDoc],
        displayedColumns: ['extension'],
      };

      expect(discoverGridProps.setRenderDocumentViewMeta).toEqual(expect.any(Function));

      act(() => {
        discoverGridProps.setRenderDocumentViewMeta?.(unrelatedRenderDocumentViewMeta);
      });

      expect(toolkit.getCurrentTab().expandedDocOwner).toBe('nested-grid');
      expect(toolkit.getCurrentTab().renderDocumentViewMeta).toEqual({
        displayedRows: [expandedDoc, nextExpandedDoc],
        displayedColumns: ['bytes'],
      });
    });
  });

  describe('pattern comparison controls', () => {
    const patternQuery =
      'FROM logs | STATS Sparkline = SPARKLINE(COUNT(*), @timestamp, 40, ?_tstart, ?_tend) BY Pattern = CATEGORIZE(message)';

    beforeEach(() => {
      discoverGridMock.mockImplementation(() => <div data-test-subj="discoverGridMock" />);
    });

    const usePatternQuery = (toolkit: InternalStateMockToolkit) => {
      toolkit.internalState.dispatch(
        internalStateActions.updateAppState({
          tabId: toolkit.getCurrentTab().id,
          appState: {
            dataSource: createEsqlDataSource(),
            query: { esql: patternQuery },
          },
        })
      );
    };

    it('passes the compare action for a compatible pattern query with the default histogram', async () => {
      const { toolkit } = await setup();
      usePatternQuery(toolkit);

      await mountComponent({
        fetchStatus: FetchStatus.COMPLETE,
        hits: esHitsMock,
        toolkit,
        dataView: dataViewMockWithTimeField,
        isChartAvailable: true,
        isHistogramComparisonAvailable: true,
      });

      await waitFor(() => {
        const discoverGridProps = discoverGridMock.mock.lastCall?.[0];
        expect(discoverGridProps?.histogramComparisonEnabled).toBe(true);
        expect(discoverGridProps?.visibleRowLeadingControls).toBeUndefined();
      });
    });

    it('does not pass the compare action while the cascade layout is active', async () => {
      const { toolkit } = await setup();
      const tabId = toolkit.getCurrentTab().id;
      usePatternQuery(toolkit);
      toolkit.internalState.dispatch(
        internalStateActions.setCascadedDocumentsState({
          tabId,
          cascadedDocumentsState: {
            availableCascadeGroups: ['Pattern'],
            selectedCascadeGroups: ['Pattern'],
            cascadedDocumentsMap: {},
          },
        })
      );

      await mountComponent({
        fetchStatus: FetchStatus.COMPLETE,
        hits: esHitsMock,
        toolkit,
        dataView: dataViewMockWithTimeField,
      });

      expect(discoverGridMock.mock.lastCall?.[0]?.histogramComparisonEnabled).toBe(false);
    });

    it('does not pass the compare action when the chart is unavailable', async () => {
      const { toolkit } = await setup();
      usePatternQuery(toolkit);

      await mountComponent({
        fetchStatus: FetchStatus.COMPLETE,
        hits: esHitsMock,
        toolkit,
        dataView: dataViewMockWithTimeField,
        isChartAvailable: false,
      });

      expect(discoverGridMock.mock.lastCall?.[0]?.histogramComparisonEnabled).toBe(false);
    });

    it('does not pass the compare action when the chart cannot show a comparison', async () => {
      const { toolkit } = await setup();
      usePatternQuery(toolkit);

      await mountComponent({
        fetchStatus: FetchStatus.COMPLETE,
        hits: esHitsMock,
        toolkit,
        dataView: dataViewMockWithTimeField,
        isChartAvailable: true,
        isHistogramComparisonAvailable: false,
      });

      expect(discoverGridMock.mock.lastCall?.[0]?.histogramComparisonEnabled).toBe(false);
    });
  });

  describe('context awareness', () => {
    it('should pass cell renderers from profile', async () => {
      const services = createDiscoverServicesMock();
      const { profilesManagerMock, rootProfileProviderMock } = createContextAwarenessMocks();
      services.profilesManager = profilesManagerMock;
      await services.profilesManager.resolveRootProfile({ solutionNavId: 'test' });

      const { toolkit } = await setup({ services });
      await mountComponent({
        fetchStatus: FetchStatus.COMPLETE,
        hits: esHitsMock,
        toolkit,
      });

      expect(rootProfileProviderMock.profile.getCellRenderers).toHaveBeenCalled();
    });

    it('passes the histogram comparison selection to cell renderers', async () => {
      const services = createDiscoverServicesMock();
      const { profilesManagerMock, rootProfileProviderMock } = createContextAwarenessMocks();
      const seenParams: CellRenderersExtensionParams[] = [];
      const getCellRenderers = rootProfileProviderMock.profile.getCellRenderers as jest.Mock;
      getCellRenderers.mockImplementation(() => (params: CellRenderersExtensionParams) => {
        seenParams.push(params);
        return {};
      });
      services.profilesManager = profilesManagerMock;
      await services.profilesManager.resolveRootProfile({ solutionNavId: 'test' });
      const selection = {
        key: 'pattern',
        label: 'Failed login',
        column: 'Pattern',
        value: 'Failed login',
        getCountQuery: () => ({ esql: 'FROM logs' }),
      };
      const spy = jest
        .spyOn(histogramComparisonState, 'useHistogramComparisonState')
        .mockReturnValue({ selection });

      const { toolkit } = await setup({ services });
      await mountComponent({
        fetchStatus: FetchStatus.COMPLETE,
        hits: esHitsMock,
        toolkit,
        isChartAvailable: true,
        isHistogramComparisonAvailable: true,
      });

      expect(seenParams.at(-1)?.histogramComparisonSelection).toEqual({
        column: 'Pattern',
        value: 'Failed login',
      });
      spy.mockRestore();
    });
  });
});
