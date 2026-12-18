/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import React, { type ComponentProps, type ForwardedRef, type ReactNode } from 'react';
import { act, render, screen } from '@testing-library/react';
import type { AggregateQuery } from '@kbn/es-query';
import { dataViewWithTimefieldMock } from '../../../../../__mocks__/data_view_with_timefield';
import { CascadedDocumentsProvider } from './cascaded_documents_provider';
import type { CascadedDocumentsContext } from './cascaded_documents_provider';
import { CascadedDocumentsLayout } from './cascaded_document_layout';
import type { CascadedDocumentsFetcher } from '../../../data_fetching/cascaded_documents_fetcher';
import type { DataTableRecord } from '@kbn/discover-utils';
import type { ESQLStatsQueryMeta } from '@kbn/esql-utils';
import type { DataCascade, DataCascadeImplRef } from '@kbn/shared-ux-document-data-cascade';
import type { ESQLDataGroupNode } from './blocks/types';
import type { useEsqlDataCascadeRowHeaderComponents } from './blocks';
import { DiscoverToolkitTestProvider } from '../../../../../__mocks__/test_provider';
import { createDiscoverServicesMock } from '../../../../../__mocks__/services';
import { getDiscoverInternalStateMock } from '../../../../../__mocks__/discover_state.mock';
import { BehaviorSubject } from 'rxjs';

/** Captured DataCascade props we assert on in tests. */
const mockDataCascadeProps: Array<
  Pick<ComponentProps<typeof DataCascade<ESQLDataGroupNode, DataTableRecord>>, 'initialState'>
> = [];

const mockGetUISnapshotStore = jest.fn().mockReturnValue(null);

const mockDataCascadeRefObject = { getUISnapshotStore: mockGetUISnapshotStore };

jest.mock('@kbn/shared-ux-document-data-cascade', () => {
  // eslint-disable-next-line @kbn/compat/typescript-no-var-requires
  const ReactLib = require('react');
  const actual = jest.requireActual('@kbn/shared-ux-document-data-cascade');
  const MockDataCascade = ReactLib.forwardRef(function MockDataCascade(
    props: ComponentProps<typeof DataCascade<ESQLDataGroupNode, DataTableRecord>>,
    ref: ForwardedRef<DataCascadeImplRef<ESQLDataGroupNode, DataTableRecord>>
  ) {
    mockDataCascadeProps.push({
      initialState: props.initialState,
    });
    ReactLib.useImperativeHandle(ref, () => mockDataCascadeRefObject, []);
    return ReactLib.createElement(
      'div',
      { 'data-testid': 'mock-data-cascade', 'data-test-subj': 'mock-data-cascade' },
      props.children
    );
  });
  return {
    ...actual,
    DataCascade: MockDataCascade,
    DataCascadeRow: ({ children }: { children?: unknown }) =>
      ReactLib.createElement('div', { 'data-testid': 'mock-data-cascade-row' }, children),
    DataCascadeRowCell: () =>
      ReactLib.createElement('div', { 'data-testid': 'mock-data-cascade-row-cell' }),
  };
});

jest.mock('@kbn/esql-utils', () => ({
  getESQLStatsQueryMeta: jest.fn(),
  // this suite stubs the package rather than loading it, so the helpers the cascade hooks reach
  // for have to be stubbed too
  isAggregateFilteringFunction: jest.fn().mockReturnValue(false),
}));

const mockGetHistogramComparison = jest.fn();
const mockGetCascadeRowHeaderConfiguration = jest.fn();
const mockHistogramAccessor = () => mockGetHistogramComparison;
const mockHeaderAccessor = () => mockGetCascadeRowHeaderConfiguration;
jest.mock('../../../../../context_awareness/hooks/use_profile_accessor', () => ({
  useProfileAccessor: (key: string) => {
    if (key === 'getHistogramComparison') return mockHistogramAccessor;
    if (key === 'getCascadeRowHeaderConfiguration') return mockHeaderAccessor;
    return <T,>(base: T) => base;
  },
}));

jest.mock('@kbn/esql-utils/src/utils/cascaded_documents_helpers/utils', () => ({
  getStatsCommandToOperateOn: jest.fn().mockReturnValue(null),
}));

jest.mock('@kbn/esql-language', () => {
  const { FunctionNames } = jest.requireActual('@kbn/esql-language');

  return {
    EsqlQuery: {
      fromSrc: jest.fn().mockReturnValue({}),
    },
    FunctionNames,
    // @kbn/monaco's Console ES|QL lexer reads this eagerly at module-load time to build its
    // keyword list, so it needs a stub here even though this suite doesn't exercise highlighting.
    esqlCommandRegistry: { getAllCommandNames: () => [] },
  };
});

const mockGetESQLStatsQueryMeta = jest.requireMock('@kbn/esql-utils').getESQLStatsQueryMeta;
const mockUseEsqlDataCascadeRowHeaderComponents: jest.MockedFunction<
  typeof useEsqlDataCascadeRowHeaderComponents
> = jest.requireMock('./blocks').useEsqlDataCascadeRowHeaderComponents;

const defaultQueryMeta: ESQLStatsQueryMeta = {
  groupByFields: [{ field: 'category', type: 'column' }],
  appliedFunctions: [{ identifier: 'count', aggregation: 'count' }],
};

jest.mock('./blocks', () => {
  // eslint-disable-next-line @kbn/compat/typescript-no-var-requires
  const ReactLib = require('react');
  const actual = jest.requireActual('./blocks');
  return {
    ...actual,
    useEsqlDataCascadeRowHeaderComponents: jest.fn().mockReturnValue({
      rowActions: [],
      rowHeaderMeta: [],
      rowHeaderTitle: null,
    }),
    useEsqlDataCascadeHeaderComponent: jest.fn().mockReturnValue(null),
    ESQLDataCascadeLeafCell: function MockESQLDataCascadeLeafCell() {
      return ReactLib.createElement('div', { 'data-testid': 'mock-cascade-leaf-cell' });
    },
  };
});

jest.mock('./blocks/use_row_header_components', () => ({
  useEsqlDataCascadeRowActionHelpers: jest.fn().mockReturnValue({
    renderRowActionPopover: () => null,
    togglePopover: jest.fn(),
  }),
}));

const createMockFetcher = (): CascadedDocumentsFetcher =>
  ({
    fetchCascadedDocuments: jest.fn().mockResolvedValue([]),
    cancelFetch: jest.fn(),
  }) as unknown as CascadedDocumentsFetcher;

const createWrapper = async (overrides?: Partial<CascadedDocumentsContext>) => {
  const esqlQuery: AggregateQuery = { esql: 'FROM logs | STATS count() BY category' };

  const contextValue: CascadedDocumentsContext = {
    availableCascadeGroups: ['category'],
    selectedCascadeGroups: ['category'],
    cascadedDocumentsFetcher: createMockFetcher(),
    cascadedLeafDataSource: undefined,
    esqlQuery,
    esqlVariables: undefined,
    histogramComparisonEnabled: false,
    timeRange: undefined,
    esqlApproximation: false,
    renderViewModeToggle: undefined,
    expandedDoc$: new BehaviorSubject<DataTableRecord | undefined>(undefined),
    expandedDocOwner$: new BehaviorSubject<string | undefined>(undefined),
    getExpandedDocSetter: jest.fn(),
    getRenderDocumentViewMetaSetter: jest.fn(),
    getDataCascadeUiState: jest.fn(),
    getDataGridUiStateMap: jest.fn().mockReturnValue(undefined),
    setDataCascadeUiState: jest.fn(),
    setDataGridUiState: jest.fn(),
    cascadeGroupingChangeHandler: jest.fn(),
    onUpdateESQLQuery: jest.fn(),
    openInNewTab: jest.fn(),
    ...overrides,
  };

  const services = createDiscoverServicesMock();
  const toolkit = getDiscoverInternalStateMock({ services });
  await toolkit.initializeTabs();
  await toolkit.initializeSingleTab({ tabId: toolkit.getCurrentTab().id });

  const Wrapper = ({ children }: { children: ReactNode }) => (
    <DiscoverToolkitTestProvider toolkit={toolkit}>
      <CascadedDocumentsProvider value={contextValue}>{children}</CascadedDocumentsProvider>
    </DiscoverToolkitTestProvider>
  );

  return { Wrapper, contextValue };
};

const defaultRows: DataTableRecord[] = [
  {
    id: '0',
    raw: { category: 'A', count: 10 },
    flattened: { category: 'A', count: 10 },
  } as DataTableRecord,
  {
    id: '1',
    raw: { category: 'A', count: 5 },
    flattened: { category: 'A', count: 5 },
  } as DataTableRecord,
  {
    id: '2',
    raw: { category: 'B', count: 20 },
    flattened: { category: 'B', count: 20 },
  } as DataTableRecord,
];

const defaultLayoutProps = {
  dataView: dataViewWithTimefieldMock,
  rows: defaultRows,
  columns: [],
  showTimeCol: false,
};

describe('CascadedDocumentsLayout', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    mockDataCascadeProps.length = 0;
    mockGetESQLStatsQueryMeta.mockReturnValue(defaultQueryMeta);
  });

  describe('when persistedCascadeUiState does not exist (getDataCascadeUiState returns undefined)', () => {
    it('renders the layout and DataCascade without throwing', async () => {
      const getDataCascadeUiState = jest.fn().mockReturnValue(undefined);
      const { Wrapper } = await createWrapper({ getDataCascadeUiState });

      expect(() => {
        render(
          <Wrapper>
            <CascadedDocumentsLayout {...defaultLayoutProps} />
          </Wrapper>
        );
      }).not.toThrow();
    });

    it('renders the cascade wrapper and mock DataCascade', async () => {
      const getDataCascadeUiState = jest.fn().mockReturnValue(undefined);
      const { Wrapper } = await createWrapper({ getDataCascadeUiState });

      render(
        <Wrapper>
          <CascadedDocumentsLayout {...defaultLayoutProps} />
        </Wrapper>
      );

      expect(screen.getByTestId('mock-data-cascade')).toBeInTheDocument();
    });

    it('passes undefined initialState to DataCascade when no persisted state', async () => {
      const getDataCascadeUiState = jest.fn().mockReturnValue(undefined);
      const { Wrapper } = await createWrapper({ getDataCascadeUiState });

      render(
        <Wrapper>
          <CascadedDocumentsLayout {...defaultLayoutProps} />
        </Wrapper>
      );

      expect(mockDataCascadeProps.length).toBeGreaterThanOrEqual(1);
      const lastProps = mockDataCascadeProps[mockDataCascadeProps.length - 1];
      expect(lastProps.initialState).toBeUndefined();
    });
  });

  describe('when persistedCascadeUiState exists', () => {
    it('passes persisted restorable state to DataCascade as initialState', async () => {
      const persistedState = {
        scrollRect: { width: 800, height: 600 },
        scrollAnchorItemIndex: 5,
        expanded: { 'row-1': true },
        rowSelection: {},
        connectedChildren: {},
      };
      const getDataCascadeUiState = jest.fn().mockReturnValue(persistedState);
      const { Wrapper } = await createWrapper({ getDataCascadeUiState });

      render(
        <Wrapper>
          <CascadedDocumentsLayout {...defaultLayoutProps} />
        </Wrapper>
      );

      expect(mockDataCascadeProps.length).toBeGreaterThanOrEqual(1);
      const lastProps = mockDataCascadeProps[mockDataCascadeProps.length - 1];
      expect(lastProps.initialState).toEqual(
        expect.objectContaining({
          scrollRect: { width: 800, height: 600 },
          scrollAnchorItemIndex: 5,
          expanded: { 'row-1': true },
          rowSelection: {},
        })
      );
    });
  });

  describe('profile row headers', () => {
    afterEach(() => {
      mockGetHistogramComparison.mockReset();
      mockGetCascadeRowHeaderConfiguration.mockReset();
    });

    it('passes the profile configuration and updates the active key on selection changes', async () => {
      const key$ = new BehaviorSubject<string | undefined>(undefined);
      const configureRow = jest.fn();
      mockGetHistogramComparison.mockReturnValue({ key$ });
      mockGetCascadeRowHeaderConfiguration.mockReturnValue(configureRow);
      const { Wrapper, contextValue } = await createWrapper({ histogramComparisonEnabled: true });

      render(
        <Wrapper>
          <CascadedDocumentsLayout {...defaultLayoutProps} />
        </Wrapper>
      );

      expect(mockGetCascadeRowHeaderConfiguration).toHaveBeenCalledWith({
        dataView: defaultLayoutProps.dataView,
        timeFieldName: defaultLayoutProps.dataView.timeFieldName,
        query: contextValue.esqlQuery,
        esqlVariables: contextValue.esqlVariables,
        isHistogramComparisonAvailable: true,
      });
      expect(mockUseEsqlDataCascadeRowHeaderComponents.mock.lastCall?.[4]).toBe(configureRow);
      for (const key of ['first', 'second', undefined]) {
        act(() => key$.next(key));
        expect(mockUseEsqlDataCascadeRowHeaderComponents.mock.lastCall?.[5]).toBe(key);
      }
      expect(mockGetCascadeRowHeaderConfiguration).toHaveBeenCalledTimes(1);
    });

    it('still allows other profile actions when the histogram cannot show a comparison', async () => {
      const configureRow = jest.fn();
      mockGetCascadeRowHeaderConfiguration.mockReturnValue(configureRow);
      const { Wrapper } = await createWrapper({ histogramComparisonEnabled: false });

      render(
        <Wrapper>
          <CascadedDocumentsLayout {...defaultLayoutProps} />
        </Wrapper>
      );

      expect(mockGetCascadeRowHeaderConfiguration).toHaveBeenCalledWith(
        expect.objectContaining({ isHistogramComparisonAvailable: false })
      );
      expect(mockUseEsqlDataCascadeRowHeaderComponents.mock.lastCall?.[4]).toBe(configureRow);
    });

    it('does not offer a comparison when the query is not supported', async () => {
      const { Wrapper } = await createWrapper({ histogramComparisonEnabled: true });

      render(
        <Wrapper>
          <CascadedDocumentsLayout {...defaultLayoutProps} />
        </Wrapper>
      );

      expect(mockUseEsqlDataCascadeRowHeaderComponents.mock.lastCall?.[4]).toBeUndefined();
      expect(mockUseEsqlDataCascadeRowHeaderComponents.mock.lastCall?.[5]).toBeUndefined();
    });
  });
});
