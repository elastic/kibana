/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { render, screen, fireEvent, act } from '@testing-library/react';
import { __IntlProvider as IntlProvider } from '@kbn/i18n-react';
import { EuiProvider } from '@elastic/eui';

import { PackQueriesStatusTable } from './pack_queries_status_table';
import { QueryDetailsFlyout } from './query_details_flyout';
import { useErrorToast } from '../../common/hooks/use_error_toast';
import { useExportFiltersContext } from '../../results/export_filters_context';
import type { ExportFiltersStore } from '../../results/export_filters_context';

// `PackQueriesStatusTable` wraps its own `ExportFiltersProvider` internally, so
// the store the toggle handler clears is the one supplied by that internal
// provider — not anything the test renders around it. Spy on the hook to
// capture that exact store instance.
jest.mock('../../results/export_filters_context', () => {
  const actual = jest.requireActual('../../results/export_filters_context');

  return {
    ...actual,
    useExportFiltersContext: jest.fn(actual.useExportFiltersContext),
  };
});

const useExportFiltersContextMock = useExportFiltersContext as jest.MockedFunction<
  typeof useExportFiltersContext
>;
jest.mock('../../routes/saved_queries/edit/tabs', () => ({
  ResultTabs: () => <div data-test-subj="mock-result-tabs" />,
}));
jest.mock('./query_details_flyout', () => ({
  QueryDetailsFlyout: jest.fn(() => null),
}));
jest.mock('../../common/hooks/use_error_toast');
jest.mock('./pack_results_header', () => ({
  PackResultsHeader: () => null,
}));
// Capturing spies rather than `() => null`: the date window these two build is
// derived entirely from the props this table hands them, so withholding a prop
// here is invisible to any assertion made further down the tree.
const mockPackViewInLensAction = jest.fn((_props: Record<string, unknown>) => null);
const mockPackViewInDiscoverAction = jest.fn((_props: Record<string, unknown>) => null);
jest.mock('../../lens/pack_view_in_lens', () => ({
  PackViewInLensAction: (props: Record<string, unknown>) => mockPackViewInLensAction(props),
}));
jest.mock('../../discover/pack_view_in_discover', () => ({
  PackViewInDiscoverAction: (props: Record<string, unknown>) => mockPackViewInDiscoverAction(props),
}));
jest.mock('../../actions/components/tags_column', () => ({
  TagsColumn: () => null,
}));
jest.mock('./row_kebab_menu', () => ({
  RowKebabMenu: () => null,
}));

const renderWithContext = (Element: React.ReactElement) =>
  render(
    <EuiProvider>
      <IntlProvider locale="en">{Element}</IntlProvider>
    </EuiProvider>
  );

/** The store instance the internal `ExportFiltersProvider` handed to the component. */
const capturedStore = (): ExportFiltersStore => {
  const store = useExportFiltersContextMock.mock.results
    .map((r) => r.value)
    .find((v): v is ExportFiltersStore => Boolean(v));
  if (!store) throw new Error('export filters store was never provided to the component');

  return store;
};

const twoItemData = [
  {
    id: 'query-1',
    action_id: 'action-query-1',
    query: 'SELECT 1;',
    agents: ['agent-1'],
    docs: 5,
    status: 'completed',
    pending: 0,
  },
  {
    id: 'query-2',
    action_id: 'action-query-2',
    query: 'SELECT 2;',
    agents: ['agent-1'],
    docs: 3,
    status: 'completed',
    pending: 0,
  },
];

describe('PackQueriesStatusTable — export filters store', () => {
  beforeEach(() => {
    jest.clearAllMocks();
  });

  it('clears the store entry for a row when it is collapsed, but not when it is expanded', () => {
    renderWithContext(
      <PackQueriesStatusTable
        actionId="parent-action-id"
        agentIds={['agent-1']}
        data={twoItemData}
      />
    );

    const store = capturedStore();

    // Seed an entry so there is state to clear, mirroring a populated Results tab.
    act(() => {
      store.setFilters('action-query-1', { total: 5, filteredTotal: 5 });
    });
    expect(store.getFilters('action-query-1')).toBeDefined();

    const toggleButton = screen.getByTestId('toggleIcon-query-1');

    // Expand row 1 — must NOT clear (this is the tab-switch-safe path: the
    // Results table mounting/unmounting underneath no longer drops the entry).
    act(() => {
      fireEvent.click(toggleButton);
    });
    expect(screen.getByTestId('mock-result-tabs')).toBeInTheDocument();
    expect(store.getFilters('action-query-1')).toBeDefined();

    // Collapse row 1 — the owner of expand/collapse state clears the entry.
    act(() => {
      fireEvent.click(toggleButton);
    });
    expect(screen.queryByTestId('mock-result-tabs')).not.toBeInTheDocument();
    expect(store.getFilters('action-query-1')).toBeUndefined();
  });
});

describe('PackQueriesStatusTable — view in Discover/Lens bounds', () => {
  const startDate = '2026-08-10T09:00:00.000Z';

  beforeEach(() => {
    jest.clearAllMocks();
  });

  // Half of https://github.com/elastic/sdh-security-team/issues/1779 was the
  // caller: the action's `@timestamp` was withheld from these components unless
  // the row belonged to a schedule, which left the live-query window with no
  // anchor to span from.
  it.each([
    ['Discover', () => mockPackViewInDiscoverAction],
    ['Lens', () => mockPackViewInLensAction],
  ])('forwards the action timestamp to %s for a live query row', (_name, getMock) => {
    renderWithContext(
      <PackQueriesStatusTable
        actionId="parent-action-id"
        agentIds={['agent-1']}
        data={twoItemData}
        startDate={startDate}
      />
    );

    expect(getMock()).toHaveBeenCalled();
    expect(getMock().mock.calls[0][0]).toEqual(
      expect.objectContaining({
        scheduleId: undefined,
        timestamp: startDate,
      })
    );
  });

  it('forwards the execution window to Discover for a scheduled row', () => {
    renderWithContext(
      <PackQueriesStatusTable
        actionId="schedule-id"
        data={twoItemData}
        startDate={startDate}
        scheduleId="schedule-id"
        executionCount={7}
      />
    );

    expect(mockPackViewInDiscoverAction.mock.calls[0][0]).toEqual(
      expect.objectContaining({
        scheduleId: 'schedule-id',
        executionCount: 7,
        timestamp: startDate,
      })
    );
  });
});

describe('PackQueriesStatusTable — query details flyout failures', () => {
  const flyoutError = new Error('Query details flyout failed');
  const setErrorToast = jest.fn();
  const queryDetailsFlyoutMock = jest.mocked(QueryDetailsFlyout);

  beforeEach(() => {
    jest.clearAllMocks();
    jest.mocked(useErrorToast).mockReturnValue(setErrorToast);
    queryDetailsFlyoutMock.mockImplementation(() => {
      throw flyoutError;
    });
  });

  afterEach(() => {
    queryDetailsFlyoutMock.mockImplementation(() => null);
    jest.restoreAllMocks();
  });

  it('keeps the table mounted and toasts when the query details flyout throws', () => {
    jest.spyOn(console, 'error').mockImplementation(() => {});
    renderWithContext(
      <PackQueriesStatusTable
        actionId="parent-action-id"
        agentIds={['agent-1']}
        data={twoItemData}
      />
    );
    const rows = screen.getAllByRole('row');

    fireEvent.click(screen.getAllByRole('button', { name: 'View query' })[0]);

    for (const row of rows) {
      expect(row).toBeInTheDocument();
    }

    expect(screen.getByText('query-1')).toBeInTheDocument();
    expect(screen.getByText('query-2')).toBeInTheDocument();
    expect(setErrorToast).toHaveBeenCalledTimes(1);
    expect(setErrorToast).toHaveBeenCalledWith(flyoutError, {
      title: 'Unable to show query details',
      toastMessage: 'Unable to show query details',
    });
  });

  it('reopens the flyout after a contained failure', () => {
    jest.spyOn(console, 'error').mockImplementation(() => {});
    renderWithContext(
      <PackQueriesStatusTable
        actionId="parent-action-id"
        agentIds={['agent-1']}
        data={twoItemData}
      />
    );

    fireEvent.click(screen.getAllByRole('button', { name: 'View query' })[0]);

    expect(setErrorToast).toHaveBeenCalledTimes(1);
    queryDetailsFlyoutMock.mockImplementation(({ action }) => (
      <div data-test-subj="mock-query-details-flyout">{action.query}</div>
    ));
    expect(screen.queryByTestId('mock-query-details-flyout')).not.toBeInTheDocument();

    fireEvent.click(screen.getAllByRole('button', { name: 'View query' })[0]);

    expect(screen.getByTestId('mock-query-details-flyout')).toHaveTextContent('SELECT 1;');
    expect(screen.getByText('query-1')).toBeInTheDocument();
    expect(screen.getByText('query-2')).toBeInTheDocument();
    expect(setErrorToast).toHaveBeenCalledTimes(1);
  });
});

describe('PackQueriesStatusTable — query details flyout session props', () => {
  it('opens the details flyout standalone at size m outside a managed flyout', () => {
    const queryDetailsFlyoutMock = jest.mocked(QueryDetailsFlyout);
    renderWithContext(
      <PackQueriesStatusTable
        actionId="parent-action-id"
        agentIds={['agent-1']}
        data={twoItemData}
      />
    );

    fireEvent.click(screen.getAllByRole('button', { name: 'View query' })[0]);

    expect(queryDetailsFlyoutMock).toHaveBeenCalledWith(
      expect.objectContaining({ flyoutProps: { session: 'never', size: 'm' } }),
      expect.anything()
    );
  });
});

describe('PackQueriesStatusTable — error rows without resolved agents', () => {
  const integrationError = 'The host does not have the Osquery Manager integration installed';

  it('renders the error text for each query when the action has no agents', () => {
    renderWithContext(
      <PackQueriesStatusTable
        actionId="parent-action-id"
        agentIds={[]}
        data={[
          { id: 'query-1', action_id: 'aq-1', agents: [], error: integrationError },
          { id: 'query-2', action_id: 'aq-2', agents: [], error: integrationError },
        ]}
      />
    );

    expect(screen.getAllByText(integrationError)).toHaveLength(2);
  });
});
