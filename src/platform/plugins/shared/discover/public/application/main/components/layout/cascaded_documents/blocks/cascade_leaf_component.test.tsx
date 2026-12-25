/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import React, { useSyncExternalStore } from 'react';
import type { AggregateQuery } from '@kbn/es-query';
import { BehaviorSubject } from 'rxjs';
import { renderWithI18n } from '@kbn/test-jest-helpers';
import type { DataTableRecord } from '@kbn/discover-utils';
import { act, render, screen, fireEvent } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { I18nProvider } from '@kbn/i18n-react';
import { createMockEsqlSource } from '@kbn/data-source/src/__mocks__/esql_source.mock';
import { buildDataTableRecord } from '@kbn/discover-utils';
import { esHitsMock } from '@kbn/discover-utils/src/__mocks__';
import {
  DataGridDensity,
  UnifiedDataTable,
  type UnifiedDataTableProps,
} from '@kbn/unified-data-table';
import {
  createChildVirtualizerController,
  type DataCascadeRowCellProps,
} from '@kbn/shared-ux-document-data-cascade';
import type { SkippedAggregateFilter } from '@kbn/esql-utils';
import { createDiscoverServicesMock } from '../../../../../../__mocks__/services';
import { getDiscoverInternalStateMock } from '../../../../../../__mocks__/discover_state.mock';
import { DiscoverTestProvider } from '../../../../../../__mocks__/test_provider';
import { dataViewWithTimefieldMock } from '../../../../../../__mocks__/data_view_with_timefield';
import { EMPTY_CONTEXT_AWARENESS_TOOLKIT } from '../../../../../../context_awareness';
import { DEFAULT_TAB_STATE, internalStateActions } from '../../../../state_management/redux';
import {
  CascadedDocumentsProvider,
  type CascadedDocumentsContext,
} from '../cascaded_documents_provider';
import {
  CustomCascadeComparisonGridBodyMemoized,
  CustomCascadeGridBodyMemoized,
  ESQLDataCascadeLeafCell,
} from './cascade_leaf_component';
import type { ESQLDataGroupNode } from './types';
import {
  CascadedDocumentsFetcher,
  type CascadedDocumentsStateManager,
} from '../../../../data_fetching/cascaded_documents_fetcher';
import type { DiscoverServices } from '../../../../../../build_services';
import type { DataSource } from '@kbn/data-source';

jest.mock('@kbn/unified-data-table', () => ({
  ...jest.requireActual('@kbn/unified-data-table'),
  UnifiedDataTable: jest.fn(() => <div data-test-subj="unifiedDataTableMock" />),
}));

const mockGetOffsetForIndex = jest.fn(() => [1234, 'center']);
const mockScrollToIndex = jest.fn();

jest.mock('@kbn/shared-ux-document-data-cascade', () => {
  const actual = jest.requireActual('@kbn/shared-ux-document-data-cascade');
  return {
    ...actual,
    useConnectedChildVirtualizer: (...args: unknown[]) => {
      const result = actual.useConnectedChildVirtualizer(...args);
      result.virtualizer.getOffsetForIndex = mockGetOffsetForIndex;
      Object.defineProperty(result.virtualizer, 'scrollToIndex', {
        value: mockScrollToIndex,
        configurable: true,
      });
      return result;
    },
  };
});

const unifiedDataTableMock = jest.mocked(UnifiedDataTable);

const esqlQuery: AggregateQuery = { esql: 'FROM logs | STATS count() BY extension' };
const expandedDoc = buildDataTableRecord(esHitsMock[0], dataViewWithTimefieldMock);
const nextExpandedDoc = buildDataTableRecord(esHitsMock[1], dataViewWithTimefieldMock);
const cellData = [expandedDoc, nextExpandedDoc];
const cellId = 'leaf-1';
const nodePath = ['extension'];
const nodePathMap = { extension: 'png' };
const nodeAggregatedValues = { 'values(tags)': ['info', 'warning'] };
const groupNode = {
  id: 'group-1',
  groupId: 'extension',
  groupValue: 'png',
  aggregatedValues: nodeAggregatedValues,
} as unknown as ESQLDataGroupNode;
// the values the row displays travel with the path, so a link copied from the flyout rebuilds the
// same narrowed query the expansion used
const cascadePath = { nodePath, nodePathMap, nodeAggregatedValues };
const cascadedLeafDataSource = createMockEsqlSource([
  { name: 'category', type: 'string', source: 'index' },
]);

const createVirtualizerController = () =>
  createChildVirtualizerController({ getRootVirtualizer: () => undefined });

const createCascadedDocumentsFetcher = (services: DiscoverServices) => {
  const stateManager: CascadedDocumentsStateManager = {
    getIsActiveInstance: jest.fn(() => true),
    getCascadedDocuments: jest.fn(() => undefined),
    setCascadedDocuments: jest.fn(),
  };
  const scopedProfilesManager = services.profilesManager.createScopedProfilesManager({
    scopedEbtManager: services.ebtManager.createScopedEBTManager(),
    toolkit: EMPTY_CONTEXT_AWARENESS_TOOLKIT,
  });

  return new CascadedDocumentsFetcher(
    services,
    scopedProfilesManager,
    stateManager,
    new BehaviorSubject<DataSource | undefined>(undefined),
    new BehaviorSubject<DataSource | undefined>(undefined)
  );
};

type StickyHeaderExtensionPoint = Parameters<
  DataCascadeRowCellProps<ESQLDataGroupNode, DataTableRecord>['children']
>[0]['stickyHeaderExtensionPoint'];

const createStickyHeaderExtensionPoint = (): StickyHeaderExtensionPoint & {
  extensionPointElement: HTMLDivElement;
} => ({
  stickyEnabled: true,
  rowIndex: 0,
  rowElement: null,
  headerElementRef: React.createRef<HTMLDivElement>(),
  extensionPointElement: document.createElement('div'),
});

const TEST_TAB_ID = 'tab-1';

const createTestStore = (
  services: DiscoverServices,
  skippedAggregateFilters: SkippedAggregateFilter[] = []
) => {
  const { internalState, runtimeStateManager } = getDiscoverInternalStateMock({ services });

  internalState.dispatch(
    internalStateActions.setTabs({
      allTabs: [
        {
          ...DEFAULT_TAB_STATE,
          id: TEST_TAB_ID,
          label: 'Tab 1',
          cascadedDocumentsState: {
            availableCascadeGroups: ['category'],
            selectedCascadeGroups: ['category'],
            cascadedDocumentsMap: {
              [groupNode.id]: { records: cellData, skippedAggregateFilters },
            },
          },
        },
      ],
      selectedTabId: TEST_TAB_ID,
      recentlyClosedTabs: [],
    })
  );

  return { internalState, runtimeStateManager };
};

const renderLeafCellWithContext = ({
  contextValue,
  services,
  store,
  stickyHeaderExtensionPoint = createStickyHeaderExtensionPoint(),
  virtualizerController = createVirtualizerController(),
}: {
  contextValue: CascadedDocumentsContext;
  services: DiscoverServices;
  store?: ReturnType<typeof createTestStore>;
  stickyHeaderExtensionPoint?: StickyHeaderExtensionPoint;
  virtualizerController?: ReturnType<typeof createVirtualizerController>;
}) => {
  const { internalState, runtimeStateManager } = store ?? createTestStore(services);

  return (
    <DiscoverTestProvider
      services={services}
      internalState={internalState}
      runtimeStateManager={runtimeStateManager}
      currentTabId={TEST_TAB_ID}
    >
      <CascadedDocumentsProvider value={contextValue}>
        <ESQLDataCascadeLeafCell
          cellData={cellData}
          cellId={cellId}
          row={groupNode}
          nodePath={nodePath}
          nodePathMap={nodePathMap}
          rowIndex={0}
          virtualizerController={virtualizerController}
          dataGridDensityState={DataGridDensity.COMPACT}
          showTimeCol={true}
          dataView={dataViewWithTimefieldMock}
          onUpdateDataGridDensity={jest.fn()}
          stickyHeaderExtensionPoint={stickyHeaderExtensionPoint}
        />
      </CascadedDocumentsProvider>
    </DiscoverTestProvider>
  );
};

const createContextValue = ({
  currentOwner,
  ownerBoundSetExpandedDoc,
  ownerBoundSetRenderDocumentViewMeta,
  services,
}: {
  currentOwner: string;
  ownerBoundSetExpandedDoc: NonNullable<UnifiedDataTableProps['setExpandedDoc']>;
  ownerBoundSetRenderDocumentViewMeta: NonNullable<
    UnifiedDataTableProps['setRenderDocumentViewMeta']
  >;
  services: DiscoverServices;
}) => {
  const getExpandedDocSetter = jest.fn(
    (owner: string): NonNullable<UnifiedDataTableProps['setExpandedDoc']> => {
      if (owner !== cellId) {
        throw new Error(`Unexpected owner: ${owner}`);
      }

      return ownerBoundSetExpandedDoc;
    }
  );

  const getRenderDocumentViewMetaSetter = jest.fn(
    (owner: string): UnifiedDataTableProps['setRenderDocumentViewMeta'] | undefined => {
      if (owner !== cellId) {
        throw new Error(`Unexpected owner: ${owner}`);
      }

      return currentOwner === cellId ? ownerBoundSetRenderDocumentViewMeta : undefined;
    }
  );

  const contextValue: CascadedDocumentsContext = {
    availableCascadeGroups: ['category'],
    selectedCascadeGroups: ['category'],
    cascadedDocumentsFetcher: createCascadedDocumentsFetcher(services),
    cascadedLeafDataSource,
    esqlQuery,
    esqlVariables: undefined,
    isHistogramComparisonAvailable: false,
    timeRange: undefined,
    esqlApproximation: false,
    renderViewModeToggle: undefined,
    expandedDoc$: new BehaviorSubject<DataTableRecord | undefined>(expandedDoc),
    expandedDocOwner$: new BehaviorSubject<string | undefined>(currentOwner),
    getExpandedDocSetter,
    getRenderDocumentViewMetaSetter,
    cascadeGroupingChangeHandler: jest.fn(),
    onUpdateESQLQuery: jest.fn(),
    openInNewTab: jest.fn(),
    getDataCascadeUiState: jest.fn(),
    getDataGridUiStateMap: jest.fn(),
    setDataCascadeUiState: jest.fn(),
    setDataGridUiState: jest.fn(),
  };

  return {
    contextValue,
    getExpandedDocSetter,
    getRenderDocumentViewMetaSetter,
  };
};

describe('ESQLDataCascadeLeafCell', () => {
  beforeEach(() => {
    jest.clearAllMocks();
  });

  it('passes owner-bound props to the leaf grid when the leaf owns the expanded doc', () => {
    const services = createDiscoverServicesMock();
    const ownerBoundSetExpandedDoc = jest.fn();
    const ownerBoundSetRenderDocumentViewMeta = jest.fn();
    const { contextValue, getExpandedDocSetter, getRenderDocumentViewMetaSetter } =
      createContextValue({
        currentOwner: cellId,
        ownerBoundSetExpandedDoc,
        ownerBoundSetRenderDocumentViewMeta,
        services,
      });

    renderWithI18n(renderLeafCellWithContext({ contextValue, services }));

    const unifiedDataTableProps = unifiedDataTableMock.mock.lastCall?.[0]!;

    expect(getExpandedDocSetter).toHaveBeenCalledWith(cellId, cascadePath);
    expect(getRenderDocumentViewMetaSetter).toHaveBeenCalledWith(cellId);
    expect(unifiedDataTableProps.rows).toEqual(cellData);
    expect(unifiedDataTableProps.dataSource).toBe(cascadedLeafDataSource);
    expect(unifiedDataTableProps.enableComparisonMode).toBe(true);
    // stable body components, so that EUI never remounts the bodies
    expect(unifiedDataTableProps.renderCustomGridBody).toBe(CustomCascadeGridBodyMemoized);
    expect(unifiedDataTableProps.renderCustomComparisonGridBody).toBe(
      CustomCascadeComparisonGridBodyMemoized
    );
    expect(unifiedDataTableProps.renderCustomComparisonToolbar).toEqual(expect.any(Function));
    expect(unifiedDataTableProps.isPaginationEnabled).toBe(false);
    expect(unifiedDataTableProps.paginationMode).toBe('infinite');
    expect(unifiedDataTableProps.renderDocumentView).toBe('external');
    expect(unifiedDataTableProps.expandedDoc).toEqual(expandedDoc);
    expect(unifiedDataTableProps.setExpandedDoc).toBe(ownerBoundSetExpandedDoc);
    expect(unifiedDataTableProps.setRenderDocumentViewMeta).toBe(
      ownerBoundSetRenderDocumentViewMeta
    );
  });

  it('updates leaf ownership wiring when the expanded doc owner changes', () => {
    const services = createDiscoverServicesMock();
    const ownerBoundSetExpandedDoc = jest.fn();
    const ownerBoundSetRenderDocumentViewMeta = jest.fn();
    const initialContext = createContextValue({
      currentOwner: 'other-leaf',
      ownerBoundSetExpandedDoc,
      ownerBoundSetRenderDocumentViewMeta,
      services,
    });

    const view = renderWithI18n(
      renderLeafCellWithContext({ contextValue: initialContext.contextValue, services })
    );

    let unifiedDataTableProps = unifiedDataTableMock.mock.lastCall?.[0]!;
    expect(unifiedDataTableProps.dataSource).toBe(cascadedLeafDataSource);
    expect(unifiedDataTableProps.expandedDoc).toBeUndefined();
    expect(unifiedDataTableProps.setExpandedDoc).toBe(ownerBoundSetExpandedDoc);
    expect(unifiedDataTableProps.setRenderDocumentViewMeta).toBeUndefined();

    const nextContext = createContextValue({
      currentOwner: cellId,
      ownerBoundSetExpandedDoc,
      ownerBoundSetRenderDocumentViewMeta,
      services,
    });

    view.rerender(renderLeafCellWithContext({ contextValue: nextContext.contextValue, services }));

    unifiedDataTableProps = unifiedDataTableMock.mock.lastCall?.[0]!;
    expect(nextContext.getExpandedDocSetter).toHaveBeenCalledWith(cellId, cascadePath);
    expect(nextContext.getRenderDocumentViewMetaSetter).toHaveBeenCalledWith(cellId);
    expect(unifiedDataTableProps.expandedDoc).toEqual(expandedDoc);
    expect(unifiedDataTableProps.setExpandedDoc).toBe(ownerBoundSetExpandedDoc);
    expect(unifiedDataTableProps.setRenderDocumentViewMeta).toBe(
      ownerBoundSetRenderDocumentViewMeta
    );
  });

  describe('sticky header extension point', () => {
    /**
     * `UnifiedDataTable` is mocked, so render the toolbar and custom grid body the leaf cell
     * hands to it, the same way `EuiDataGrid` would: toolbar first, then the grid body.
     */
    const renderGridPartsFromProps = (props: UnifiedDataTableProps) => {
      const BodyElement = props.renderCustomGridBody!;
      return (
        <div data-test-subj="gridRoot">
          {props.renderCustomToolbar!({
            toolbarProps: {
              hasRoomForGridControls: true,
              columnControl: null,
              columnSortingControl: null,
              keyboardShortcutsControl: null,
              displayControl: null,
              fullScreenControl: null,
            },
            gridProps: {},
          })}
          <div data-test-subj="gridBody">
            <BodyElement
              Cell={() => null}
              visibleColumns={[]}
              visibleRowData={{ startRow: 0, endRow: 0, visibleRowCount: 0 }}
              headerRow={
                <div data-test-subj="gridHeaderRow">
                  <input aria-label="Column setting" defaultValue="initial" />
                </div>
              }
              footerRow={null}
              gridWidth={800}
              setCustomGridBodyProps={jest.fn()}
            />
          </div>
        </div>
      );
    };

    const renderLeafAndGridParts = (
      stickyHeaderExtensionPoint: StickyHeaderExtensionPoint,
      skippedAggregateFilters: SkippedAggregateFilter[] = []
    ) => {
      const services = createDiscoverServicesMock();
      const store = createTestStore(services, skippedAggregateFilters);
      const { contextValue } = createContextValue({
        currentOwner: cellId,
        ownerBoundSetExpandedDoc: jest.fn(),
        ownerBoundSetRenderDocumentViewMeta: jest.fn(),
        services,
      });

      unifiedDataTableMock.mockImplementation(renderGridPartsFromProps);
      const virtualizerController = createVirtualizerController();
      const renderLeaf = (extensionPoint: StickyHeaderExtensionPoint) =>
        renderLeafCellWithContext({
          contextValue,
          services,
          store,
          stickyHeaderExtensionPoint: extensionPoint,
          virtualizerController,
        });
      const view = render(renderLeaf(stickyHeaderExtensionPoint), { wrapper: I18nProvider });
      return {
        store,
        rerender: (extensionPoint: StickyHeaderExtensionPoint) =>
          view.rerender(renderLeaf(extensionPoint)),
      };
    };

    // the toolbar renders into the extension point element, which has to be part of the document
    const renderWithSkippedAggregateFilters = (
      skippedAggregateFilters: SkippedAggregateFilter[]
    ) => {
      const extensionPointElement = document.createElement('div');
      document.body.appendChild(extensionPointElement);

      const { store } = renderLeafAndGridParts(
        { ...createStickyHeaderExtensionPoint(), extensionPointElement },
        skippedAggregateFilters
      );

      return { extensionPointElement, store };
    };

    it('does not warn when the documents were narrowed by every aggregate the row displays', () => {
      const { extensionPointElement } = renderWithSkippedAggregateFilters([]);

      try {
        expect(screen.queryByTestId('cascadeLeafUnconstrainedAggregatesWarning')).toBeNull();
      } finally {
        extensionPointElement.remove();
      }
    });

    it.each<[SkippedAggregateFilter, string]>([
      [
        { reason: 'over_cap', aggregate: 'vals', valueCount: 312, maxValues: 20 },
        'vals displays 312 values, more than the 20 a single filter carries.',
      ],
      [
        { reason: 'over_cap', aggregate: 'vals', valueCount: 312, maxValues: 50 },
        'vals displays 312 values, more than the 50 a single filter carries.',
      ],
      [
        { reason: 'column_defined_by_query', aggregate: 'vals', valueCount: 312 },
        'The query creates the column vals collects, so its values cannot be matched against the documents.',
      ],
      [
        { reason: 'aggregate_over_expression', aggregate: 'vals', valueCount: 312 },
        'vals collects the result of an expression, which the documents do not hold.',
      ],
      [
        { reason: 'unsupported_field', aggregate: 'vals', valueCount: 312 },
        'The field vals collects cannot be filtered on.',
      ],
    ])('explains an aggregate left out because of %o', async (skipped, explanation) => {
      const { extensionPointElement } = renderWithSkippedAggregateFilters([skipped]);

      try {
        const warning = screen.getByTestId('cascadeLeafUnconstrainedAggregatesWarning');
        expect(extensionPointElement).toContainElement(warning);
        // the icon is named for assistive technology, the explanation is the tooltip it opens
        expect(warning).toHaveTextContent(
          'Results are not narrowed by every value the row displays'
        );

        await userEvent.hover(warning);

        const tooltip = await screen.findByRole('tooltip');
        expect(tooltip).toHaveTextContent(explanation);
        expect(tooltip).toHaveTextContent(
          'These results include every document of the group, whether or not it holds one of the values displayed.'
        );
      } finally {
        extensionPointElement.remove();
      }
    });

    it('names every aggregate the documents were not narrowed by', async () => {
      const { extensionPointElement } = renderWithSkippedAggregateFilters([
        { reason: 'over_cap', aggregate: 'vals', valueCount: 312, maxValues: 20 },
        { reason: 'unsupported_field', aggregate: 'tags_seen', valueCount: 4 },
      ]);

      try {
        const warning = screen.getByTestId('cascadeLeafUnconstrainedAggregatesWarning');

        await userEvent.hover(warning);

        const tooltip = await screen.findByRole('tooltip');
        expect(tooltip).toHaveTextContent('Not narrowed by vals, tags_seen');
        expect(tooltip).toHaveTextContent('vals displays 312 values');
        expect(tooltip).toHaveTextContent('The field tags_seen collects cannot be filtered on.');
      } finally {
        extensionPointElement.remove();
      }
    });

    it('clears the warning reactively when cached cascaded documents are reset', () => {
      const { extensionPointElement, store } = renderWithSkippedAggregateFilters([
        { reason: 'over_cap', aggregate: 'vals', valueCount: 312, maxValues: 20 },
      ]);

      try {
        expect(screen.getByTestId('cascadeLeafUnconstrainedAggregatesWarning')).toBeInTheDocument();

        act(() => {
          store.internalState.dispatch(
            internalStateActions.setCascadedDocumentsState({
              tabId: TEST_TAB_ID,
              cascadedDocumentsState: {
                availableCascadeGroups: ['category'],
                selectedCascadeGroups: ['category'],
                cascadedDocumentsMap: {},
              },
            })
          );
        });

        expect(screen.queryByTestId('cascadeLeafUnconstrainedAggregatesWarning')).toBeNull();
      } finally {
        extensionPointElement.remove();
      }
    });

    it('renders the toolbar and column headers in the persistent inline host', () => {
      const extensionPointElement = document.createElement('div');
      document.body.appendChild(extensionPointElement);
      try {
        renderLeafAndGridParts({ ...createStickyHeaderExtensionPoint(), extensionPointElement });
        expect(extensionPointElement).toContainElement(
          screen.getByTestId('unifiedDataTableToolbar')
        );
        expect(extensionPointElement).toContainElement(screen.getByTestId('gridHeaderRow'));
        const body = screen.getByTestId('discoverCascadeCustomDataGridBody');
        expect(body).not.toHaveAttribute('data-sticky-header-active');
        expect(body.style.getPropertyValue('--discoverCascadeStickyHeaderSpacer')).toBe('');
      } finally {
        extensionPointElement.remove();
      }
    });

    it('preserves the body, toolbar, and headers through fullscreen round trips', () => {
      const extensionPointElement = document.createElement('div');
      document.body.appendChild(extensionPointElement);
      try {
        renderLeafAndGridParts({ ...createStickyHeaderExtensionPoint(), extensionPointElement });
        const body = screen.getByTestId('discoverCascadeCustomDataGridBody');
        const toolbar = screen.getByTestId('unifiedDataTableToolbar');
        const headerRow = screen.getByTestId('gridHeaderRow');
        expect(unifiedDataTableMock.mock.lastCall?.[0].additionalSearchScopeElements).toEqual([
          extensionPointElement,
        ]);
        const headerInput = screen.getByRole('textbox', { name: 'Column setting' });
        headerInput.focus();
        fireEvent.change(headerInput, { target: { value: 'retained' } });
        act(() => unifiedDataTableMock.mock.lastCall?.[0].onFullScreenChange?.(true));
        expect(headerInput).toHaveFocus();
        expect(headerInput).toHaveValue('retained');
        expect(unifiedDataTableMock.mock.lastCall?.[0].additionalSearchScopeElements).toEqual([]);
        expect(screen.getByTestId('discoverCascadeCustomDataGridBody')).toBe(body);
        expect(screen.getByTestId('gridRoot')).toContainElement(toolbar);
        expect(body).toContainElement(headerRow);
        expect(extensionPointElement).not.toContainElement(toolbar);
        act(() => unifiedDataTableMock.mock.lastCall?.[0].onFullScreenChange?.(false));
        expect(headerInput).toHaveFocus();
        expect(headerInput).toHaveValue('retained');
        expect(unifiedDataTableMock.mock.lastCall?.[0].additionalSearchScopeElements).toEqual([
          extensionPointElement,
        ]);
        expect(screen.getByTestId('discoverCascadeCustomDataGridBody')).toBe(body);
        expect(extensionPointElement).toContainElement(toolbar);
        expect(extensionPointElement).toContainElement(headerRow);
      } finally {
        extensionPointElement.remove();
      }
    });

    it('keeps the same header host when sticky positioning is disabled', () => {
      const extensionPointElement = document.createElement('div');
      document.body.appendChild(extensionPointElement);
      try {
        const view = renderLeafAndGridParts({
          ...createStickyHeaderExtensionPoint(),
          extensionPointElement,
        });
        const body = screen.getByTestId('discoverCascadeCustomDataGridBody');
        const toolbar = screen.getByTestId('unifiedDataTableToolbar');
        view.rerender({
          ...createStickyHeaderExtensionPoint(),
          stickyEnabled: false,
          extensionPointElement,
        });
        expect(screen.getByTestId('discoverCascadeCustomDataGridBody')).toBe(body);
        expect(extensionPointElement).toContainElement(toolbar);
        expect(extensionPointElement).toContainElement(screen.getByTestId('gridHeaderRow'));
      } finally {
        extensionPointElement.remove();
      }
    });

    it('scrolls the custom virtualized body to the active in-table search match', () => {
      renderLeafAndGridParts(createStickyHeaderExtensionPoint());

      const unifiedDataTableProps = unifiedDataTableMock.mock.lastCall?.[0]!;
      expect(unifiedDataTableProps.enableInTableSearch).toBe(true);

      unifiedDataTableProps.scrollToCell!({ rowIndex: 7, columnIndex: 1, align: 'center' });

      expect(mockScrollToIndex).toHaveBeenCalledWith(7, { align: 'auto', behavior: 'auto' });
    });
  });
  describe('comparison of the selected documents', () => {
    type GridView = 'documents' | 'comparison';
    type CascadeRootVirtualizer = NonNullable<
      ReturnType<Parameters<typeof createChildVirtualizerController>[0]['getRootVirtualizer']>
    >;

    const toolbarProps = {
      hasRoomForGridControls: true,
      columnControl: null,
      columnSortingControl: null,
      keyboardShortcutsControl: null,
      displayControl: null,
      fullScreenControl: null,
    };
    const gridBodyProps = {
      Cell: () => null,
      visibleColumns: [],
      visibleRowData: { startRow: 0, endRow: 0, visibleRowCount: 0 },
      headerRow: <div data-test-subj="gridHeaderRow" />,
      footerRow: null,
      gridWidth: 800,
      setCustomGridBodyProps: jest.fn(),
    };

    beforeEach(() => {
      jest.useFakeTimers();
      mockScrollToIndex.mockClear();
    });

    afterEach(() => {
      jest.useRealTimers();
    });

    /**
     * Renders the leaf with a `UnifiedDataTable` that mounts the toolbar and custom body of the given view,
     * the way `EuiDataGrid` does.
     */
    const renderLeafWithGridParts = (initialView: GridView) => {
      let view = initialView;
      const listeners = new Set<() => void>();
      const subscribe = (listener: () => void) => {
        listeners.add(listener);
        return () => listeners.delete(listener);
      };
      unifiedDataTableMock.mockImplementation((props) => {
        const currentView = useSyncExternalStore(subscribe, () => view);
        const BodyElement =
          currentView === 'comparison'
            ? props.renderCustomComparisonGridBody!
            : props.renderCustomGridBody!;
        return (
          <div data-test-subj="gridRoot">
            {currentView === 'comparison'
              ? props.renderCustomComparisonToolbar!({
                  toolbar: <div data-test-subj="comparisonToolbar" />,
                  toolbarProps,
                })
              : props.renderCustomToolbar!({ toolbarProps, gridProps: {} })}
            <BodyElement {...gridBodyProps} />
          </div>
        );
      });

      const rootVirtualizer = {
        scrollOffset: 0,
        scrollElement: document.createElement('div'),
        measurementsCache: [],
        elementsCache: new Map(),
        options: { getItemKey: (index: number) => index, measureElement: jest.fn() },
        resizeItem: jest.fn(),
        cancelScroll: jest.fn(),
      } as unknown as CascadeRootVirtualizer;
      const virtualizerController = createChildVirtualizerController({
        getRootVirtualizer: () => rootVirtualizer,
      });
      virtualizerController.markRootStable();

      const extensionPointElement = document.createElement('div');
      document.body.appendChild(extensionPointElement);
      const services = createDiscoverServicesMock();
      const { contextValue } = createContextValue({
        currentOwner: cellId,
        ownerBoundSetExpandedDoc: jest.fn(),
        ownerBoundSetRenderDocumentViewMeta: jest.fn(),
        services,
      });
      render(
        renderLeafCellWithContext({
          contextValue,
          services,
          virtualizerController,
          stickyHeaderExtensionPoint: {
            ...createStickyHeaderExtensionPoint(),
            extensionPointElement,
          },
        }),
        { wrapper: I18nProvider }
      );
      // the staggered activation of the mounted view
      act(() => {
        jest.advanceTimersByTime(16);
      });

      return {
        extensionPointElement,
        virtualizerController,
        scrolledIntoView: () =>
          mockScrollToIndex.mock.calls.some(
            ([index, options]) => index === 0 && options?.align === 'start'
          ),
        showView: (nextView: GridView) => {
          act(() => {
            view = nextView;
            listeners.forEach((listener) => listener());
          });
        },
        cleanup: () => extensionPointElement.remove(),
      };
    };

    it('renders the comparison toolbar and headers in the persistent inline host', () => {
      const { extensionPointElement, showView, cleanup } = renderLeafWithGridParts('documents');
      try {
        showView('comparison');

        expect(screen.getByTestId('discoverCascadeComparisonGridBody')).toBeInTheDocument();
        expect(extensionPointElement).toContainElement(screen.getByTestId('comparisonToolbar'));
        expect(extensionPointElement).toContainElement(screen.getByTestId('gridHeaderRow'));
      } finally {
        cleanup();
      }
    });

    it('scrolls the group into view when the comparison replaces the documents', () => {
      const { scrolledIntoView, showView, cleanup } = renderLeafWithGridParts('documents');
      try {
        expect(scrolledIntoView()).toBe(false);

        showView('comparison');

        expect(scrolledIntoView()).toBe(true);
      } finally {
        cleanup();
      }
    });

    it('keeps the cascade scroll position when an active comparison is mounted again', () => {
      const { scrolledIntoView, cleanup } = renderLeafWithGridParts('comparison');
      try {
        expect(scrolledIntoView()).toBe(false);
      } finally {
        cleanup();
      }
    });

    it('keeps the cell detached when the comparison replaces the documents in full screen', () => {
      const { virtualizerController, showView, cleanup } = renderLeafWithGridParts('documents');
      try {
        act(() => unifiedDataTableMock.mock.lastCall?.[0].onFullScreenChange?.(true));
        expect(virtualizerController.isDetached(cellId)).toBe(true);

        showView('comparison');

        expect(virtualizerController.getConnectedChildren().get(cellId)).toMatchObject({
          connectionId: 'comparison',
          isDetached: true,
        });
      } finally {
        cleanup();
      }
    });
  });
});
