/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import type { ComponentProps } from 'react';
import React, { useContext, useEffect } from 'react';
import { renderWithKibanaRenderContext } from '@kbn/test-jest-helpers';
import { act, screen, waitFor } from '@testing-library/react';
import { buildDataViewMock, dataViewMock } from '@kbn/discover-utils/src/__mocks__';
import type { DiscoverTopNavProps } from './discover_topnav';
import { DataSourceType } from '../../../../../common/data_sources';
import { DiscoverTopNav } from './discover_topnav';
import { createDiscoverServicesMock } from '../../../../__mocks__/services';
import {
  getDiscoverInternalStateMock,
  type InternalStateMockToolkit,
} from '../../../../__mocks__/discover_state.mock';
import type { SearchBarCustomization } from '../../../../customizations';
import type { DiscoverCustomizationId } from '../../../../customizations/customization_service';
import { useDiscoverCustomization } from '../../../../customizations';
import { internalStateActions } from '../../state_management/redux';
import { DiscoverToolkitTestProvider } from '../../../../__mocks__/test_provider';
import { DiscoverTopNavMenuProvider, discoverTopNavMenuContext } from './discover_topnav_menu';
import type { AppMenuConfig } from '@kbn/core-chrome-app-menu-components';
import { FetchStatus } from '../../../types';

let mockDiscoverService = createDiscoverServicesMock();
type AggregateQueryTopNavMenuProps = ComponentProps<
  typeof mockDiscoverService.navigation.ui.AggregateQueryTopNavMenu
>;

const MockAggregateQueryTopNavMenu = (props: AggregateQueryTopNavMenuProps) => {
  const {
    dataViewPickerComponentProps,
    dataViewPickerOverride,
    onQuerySubmit,
    disableSubmitAction,
    showDatePicker,
    esqlCommandHeat,
    esqlStepPreview,
  } = props;

  return (
    <div
      data-test-subj="aggregate-query-top-nav-menu"
      data-has-data-view-picker-component-props={String(Boolean(dataViewPickerComponentProps))}
      data-has-data-view-picker-override={String(Boolean(dataViewPickerOverride))}
      data-disable-submit-action={String(Boolean(disableSubmitAction))}
      data-has-command-heat={String(Boolean(esqlCommandHeat))}
      data-has-step-preview={String(Boolean(esqlStepPreview))}
      data-date-picker-disabled={
        typeof showDatePicker === 'object' ? String(showDatePicker.disabled) : 'false'
      }
    >
      {dataViewPickerOverride}
      <button
        data-test-subj="mock-query-submit"
        onClick={() =>
          onQuerySubmit?.(
            {
              dateRange: { from: 'now-15m', to: 'now' },
              query: { esql: 'FROM test' },
            },
            true
          )
        }
      >
        Submit
      </button>
    </div>
  );
};

const MockCustomSearchBar: typeof mockDiscoverService.navigation.ui.AggregateQueryTopNavMenu =
  () => <div data-test-subj="custom-search-bar" />;

const mockSearchBarCustomization: SearchBarCustomization = {
  id: 'search_bar',
  CustomDataViewPicker: jest.fn(() => <div data-test-subj="custom-data-view-picker" />),
};

const mockSearchBarCustomizationWithCustomSearchBar: SearchBarCustomization = {
  id: 'search_bar',
  CustomSearchBar: MockCustomSearchBar,
};

const mockSearchBarCustomizationWithHiddenDataViewPicker: SearchBarCustomization = {
  id: 'search_bar',
  hideDataViewPicker: true,
};

const mockQueryProfileHeat: Record<string, { query: string; commands: [] } | undefined> = {};
const mockClearQueryProfileHeat = jest.fn();

jest.mock('@kbn/data-plugin/public', () => ({
  ...jest.requireActual('@kbn/data-plugin/public'),
  useQueryProfileHeat: (editorId: string) => mockQueryProfileHeat[editorId],
  clearQueryProfileHeat: (editorId: string) => mockClearQueryProfileHeat(editorId),
}));

let mockUseCustomizations = false;

jest.mock('@kbn/change-history-ui', () => ({
  useChangeHistoryModal: () => ({ openModal: jest.fn() }),
}));

jest.mock('../../../../customizations', () => ({
  ...jest.requireActual('../../../../customizations'),
  useDiscoverCustomization: jest.fn(),
}));

const mockDefaultCapabilities = {
  discover_v2: { save: true },
} as unknown as typeof mockDiscoverService.capabilities;

async function setup(
  {
    capabilities,
  }: {
    capabilities?: Partial<typeof mockDiscoverService.capabilities>;
  } = { capabilities: mockDefaultCapabilities }
) {
  mockDiscoverService = createDiscoverServicesMock();
  if (capabilities) {
    mockDiscoverService.capabilities = capabilities as typeof mockDiscoverService.capabilities;
  }
  mockDiscoverService.navigation.ui.AggregateQueryTopNavMenu = MockAggregateQueryTopNavMenu;

  const toolkit = getDiscoverInternalStateMock({
    services: mockDiscoverService,
    persistedDataViews: [dataViewMock],
  });

  await toolkit.initializeTabs();
  const tabId = toolkit.getCurrentTab().id;

  // Skip the initial fetch so tests fully own data$.main$ and no async emission races their explicit `.next()`.
  toolkit.internalState.dispatch(
    internalStateActions.setSkipInitialFetch({ tabId, skipInitialFetch: true })
  );
  await toolkit.initializeSingleTab({ tabId, skipWaitForDataFetching: true });

  toolkit.internalState.dispatch(
    internalStateActions.setDataView({
      tabId,
      dataView: dataViewMock,
    })
  );

  const props: DiscoverTopNavProps = {
    savedQuery: '',
    onFieldEdited: jest.fn(),
  };

  return { toolkit, props };
}

// Helper component to capture the topNavMenu from context
let capturedTopNavMenu: AppMenuConfig | undefined;
const TopNavMenuCapture = () => {
  const { topNavMenu$ } = useContext(discoverTopNavMenuContext);

  useEffect(() => {
    const subscription = topNavMenu$.subscribe((menu) => {
      capturedTopNavMenu = menu;
    });

    return () => {
      subscription.unsubscribe();
    };
  }, [topNavMenu$]);

  return null;
};

const renderTestComponent = ({
  toolkit,
  props,
}: {
  toolkit: InternalStateMockToolkit;
  props: DiscoverTopNavProps;
}) =>
  renderWithKibanaRenderContext(
    <DiscoverToolkitTestProvider toolkit={toolkit}>
      <DiscoverTopNavMenuProvider customizationContext={toolkit.customizationContext}>
        <TopNavMenuCapture />
        <DiscoverTopNav {...props} />
      </DiscoverTopNavMenuProvider>
    </DiscoverToolkitTestProvider>
  );

describe('Discover topnav component', () => {
  beforeEach(() => {
    mockUseCustomizations = false;
    capturedTopNavMenu = undefined;
    jest.clearAllMocks();

    (useDiscoverCustomization as jest.Mock).mockImplementation((id: DiscoverCustomizationId) => {
      if (!mockUseCustomizations) {
        return undefined;
      }

      switch (id) {
        case 'search_bar':
          return mockSearchBarCustomization;
        default:
          throw new Error(`Unknown customization id: ${id}`);
      }
    });
  });

  test('generated config of AppMenuConfig is correct when discover save permissions are assigned', async () => {
    const { toolkit, props } = await setup({ capabilities: { discover_v2: { save: true } } });
    renderTestComponent({ toolkit, props });

    await waitFor(() => {
      expect(capturedTopNavMenu).toBeDefined();
    });

    const itemIds = capturedTopNavMenu?.items?.map((item) => item.id) || [];
    expect(itemIds).toEqual(['new', 'open', 'inspect']);
    expect(capturedTopNavMenu?.primaryActionItem?.id).toBe('save');
  });

  test('generated config of AppMenuConfig is correct when no discover save permissions are assigned', async () => {
    const { toolkit, props } = await setup({ capabilities: { discover_v2: { save: false } } });
    renderTestComponent({ toolkit, props });

    await waitFor(() => {
      expect(capturedTopNavMenu).toBeDefined();
    });

    const itemIds = capturedTopNavMenu?.items?.map((item) => item.id) || [];
    expect(itemIds).toEqual(['new', 'open', 'inspect']);
    expect(capturedTopNavMenu?.primaryActionItem).toBeUndefined();
  });

  test('disables submit when the ES|QL editor is empty after a search', async () => {
    const { toolkit, props } = await setup();
    const tabId = toolkit.getCurrentTab().id;

    toolkit.internalState.dispatch(
      internalStateActions.updateAppState({ tabId, appState: { query: { esql: '' } } })
    );
    toolkit.getCurrentTabDataStateContainer().data$.main$.next({
      fetchStatus: FetchStatus.COMPLETE,
      foundDocuments: true,
    });

    renderTestComponent({ toolkit, props });

    await waitFor(() => {
      expect(screen.getByTestId('aggregate-query-top-nav-menu')).toHaveAttribute(
        'data-disable-submit-action',
        'true'
      );
    });
  });

  describe('the shares of the commands of a query, shown on the editor', () => {
    const heat = { query: 'FROM test', commands: [] as [] };
    const useEsqlQuery = async () => {
      const { toolkit, props } = await setup();
      toolkit.internalState.dispatch(
        internalStateActions.updateAppState({
          tabId: toolkit.getCurrentTab().id,
          appState: { query: { esql: 'FROM test' } },
        })
      );
      return { toolkit, props, tabId: toolkit.getCurrentTab().id };
    };
    const hasHeat = () => screen.getByTestId('aggregate-query-top-nav-menu');

    beforeEach(() => mockClearQueryProfileHeat.mockClear());
    afterEach(() => {
      Object.keys(mockQueryProfileHeat).forEach((id) => delete mockQueryProfileHeat[id]);
    });

    test('are passed to the search bar of an ES|QL query', async () => {
      const { toolkit, props, tabId } = await useEsqlQuery();
      mockQueryProfileHeat[tabId] = heat;

      renderTestComponent({ toolkit, props });

      await waitFor(() => {
        expect(hasHeat()).toHaveAttribute('data-has-command-heat', 'true');
      });
    });

    test('of another tab are not shown on the editor of this one', async () => {
      const { toolkit, props } = await useEsqlQuery();
      mockQueryProfileHeat['another-tab'] = heat;

      renderTestComponent({ toolkit, props });

      await waitFor(() => {
        expect(hasHeat()).toHaveAttribute('data-has-command-heat', 'false');
      });
    });

    test('are left out for a query that is not ES|QL', async () => {
      const { toolkit, props } = await setup();
      mockQueryProfileHeat[toolkit.getCurrentTab().id] = heat;

      renderTestComponent({ toolkit, props });

      await waitFor(() => {
        expect(hasHeat()).toHaveAttribute('data-has-command-heat', 'false');
      });
    });

    test('are taken off the editor of this tab when its query runs again', async () => {
      const { toolkit, props, tabId } = await useEsqlQuery();
      renderTestComponent({ toolkit, props });
      expect(mockClearQueryProfileHeat).not.toHaveBeenCalled();

      await act(async () => {
        toolkit.getCurrentTabDataStateContainer().data$.main$.next({
          fetchStatus: FetchStatus.LOADING,
        });
      });

      expect(mockClearQueryProfileHeat).toHaveBeenCalledWith(tabId);
    });
  });

  describe('the preview of a step of the query', () => {
    const openPreview = (toolkit: InternalStateMockToolkit) => {
      const { stepPreview$ } = toolkit.runtimeStateManager.tabs.byId[toolkit.getCurrentTab().id];
      const abortController = new AbortController();
      stepPreview$.next({
        request: { query: 'FROM test | LIMIT 5', steps: [], activeIndex: 0 },
        context: { esqlApproximation: false },
        isLoading: true,
        abortController,
      });
      return { stepPreview$, abortController };
    };

    test('is only offered to the editor of an ES|QL query', async () => {
      const { toolkit, props } = await setup();
      renderTestComponent({ toolkit, props });
      const topNavMenu = screen.getByTestId('aggregate-query-top-nav-menu');
      expect(topNavMenu).toHaveAttribute('data-has-step-preview', 'false');

      act(() => {
        toolkit.internalState.dispatch(
          internalStateActions.updateAppState({
            tabId: toolkit.getCurrentTab().id,
            appState: { query: { esql: 'FROM test' } },
          })
        );
      });

      await waitFor(() => expect(topNavMenu).toHaveAttribute('data-has-step-preview', 'true'));
    });

    test('closes when the query runs, to show its results', async () => {
      const { toolkit, props } = await setup();
      renderTestComponent({ toolkit, props });
      const { stepPreview$, abortController } = openPreview(toolkit);

      await act(async () => screen.getByTestId('mock-query-submit').click());

      expect(stepPreview$.getValue()).toBeUndefined();
      expect(abortController.signal.aborted).toBe(true);
    });

    test('closes when its tab is disconnected', async () => {
      const { toolkit } = await setup();
      const { stepPreview$, abortController } = openPreview(toolkit);

      toolkit.internalState.dispatch(
        internalStateActions.disconnectTab({ tabId: toolkit.getCurrentTab().id })
      );

      expect(stepPreview$.getValue()).toBeUndefined();
      expect(abortController.signal.aborted).toBe(true);
    });
  });

  test('disables submit on an uninitialized ES|QL tab with an empty query', async () => {
    const { toolkit, props } = await setup();
    const tabId = toolkit.getCurrentTab().id;

    toolkit.internalState.dispatch(
      internalStateActions.updateAppState({ tabId, appState: { query: { esql: '' } } })
    );
    toolkit.getCurrentTabDataStateContainer().data$.main$.next({
      fetchStatus: FetchStatus.UNINITIALIZED,
    });

    renderTestComponent({ toolkit, props });

    await waitFor(() => {
      expect(screen.getByTestId('aggregate-query-top-nav-menu')).toHaveAttribute(
        'data-disable-submit-action',
        'true'
      );
    });
  });

  test('keeps submit enabled when an uninitialized ES|QL tab has a search draft', async () => {
    const { toolkit, props } = await setup();
    const tabId = toolkit.getCurrentTab().id;

    toolkit.internalState.dispatch(
      internalStateActions.updateAppState({ tabId, appState: { query: { esql: '' } } })
    );
    toolkit.internalState.dispatch(
      internalStateActions.setSearchDraftUiState({
        tabId,
        searchDraftUiState: { query: { esql: 'FROM test' } },
      })
    );
    toolkit.getCurrentTabDataStateContainer().data$.main$.next({
      fetchStatus: FetchStatus.UNINITIALIZED,
    });

    renderTestComponent({ toolkit, props });

    await waitFor(() => {
      expect(screen.getByTestId('aggregate-query-top-nav-menu')).toHaveAttribute(
        'data-disable-submit-action',
        'false'
      );
    });
  });

  describe('date picker', () => {
    it('disables the date picker for an ES|QL view without a time field', async () => {
      const { toolkit, props } = await setup();
      const tabId = toolkit.getCurrentTab().id;
      const esqlViewNoTimeField = buildDataViewMock({ name: 'esql-view', type: 'esql' });

      toolkit.internalState.dispatch(
        internalStateActions.setDataView({ tabId, dataView: esqlViewNoTimeField })
      );
      toolkit.internalState.dispatch(
        internalStateActions.updateAppState({
          tabId,
          appState: { query: { esql: 'FROM test' }, dataSource: { type: DataSourceType.Esql } },
        })
      );

      renderTestComponent({ toolkit, props });

      await waitFor(() => {
        expect(screen.getByTestId('aggregate-query-top-nav-menu')).toHaveAttribute(
          'data-date-picker-disabled',
          'true'
        );
      });
    });

    it('enables the date picker for an ES|QL view with a time field', async () => {
      const { toolkit, props } = await setup();
      const tabId = toolkit.getCurrentTab().id;
      const esqlViewWithTimeField = buildDataViewMock({
        name: 'esql-view',
        type: 'esql',
        timeFieldName: '@timestamp',
      });

      toolkit.internalState.dispatch(
        internalStateActions.setDataView({ tabId, dataView: esqlViewWithTimeField })
      );
      toolkit.internalState.dispatch(
        internalStateActions.updateAppState({
          tabId,
          appState: { query: { esql: 'FROM test' }, dataSource: { type: DataSourceType.Esql } },
        })
      );

      renderTestComponent({ toolkit, props });

      await waitFor(() => {
        expect(screen.getByTestId('aggregate-query-top-nav-menu')).toHaveAttribute(
          'data-date-picker-disabled',
          'false'
        );
      });
    });
  });

  describe('search bar customization', () => {
    it('should render custom Search Bar', async () => {
      (useDiscoverCustomization as jest.Mock).mockImplementation((id: DiscoverCustomizationId) => {
        if (id === 'search_bar') {
          return mockSearchBarCustomizationWithCustomSearchBar;
        }
      });

      const { toolkit, props } = await setup();
      renderTestComponent({ toolkit, props });

      expect(screen.getByTestId('custom-search-bar')).toBeVisible();
      expect(screen.queryByTestId('aggregate-query-top-nav-menu')).not.toBeInTheDocument();
    });

    it('should render CustomDataViewPicker', async () => {
      mockUseCustomizations = true;
      const { toolkit, props } = await setup();
      renderTestComponent({ toolkit, props });

      const topNav = screen.getByTestId('aggregate-query-top-nav-menu');

      expect(topNav).toHaveAttribute('data-has-data-view-picker-component-props', 'false');
      expect(topNav).toHaveAttribute('data-has-data-view-picker-override', 'true');
      expect(screen.getByTestId('custom-data-view-picker')).toBeVisible();
    });

    it('should not render the dataView picker when hideDataViewPicker is true', async () => {
      (useDiscoverCustomization as jest.Mock).mockImplementation((id: DiscoverCustomizationId) => {
        if (id === 'search_bar') {
          return mockSearchBarCustomizationWithHiddenDataViewPicker;
        }
      });

      const { toolkit, props } = await setup();
      renderTestComponent({ toolkit, props });

      const topNav = screen.getByTestId('aggregate-query-top-nav-menu');

      expect(topNav).toHaveAttribute('data-has-data-view-picker-component-props', 'false');
      expect(topNav).toHaveAttribute('data-has-data-view-picker-override', 'false');
      expect(screen.queryByTestId('custom-data-view-picker')).not.toBeInTheDocument();
    });
  });
});
