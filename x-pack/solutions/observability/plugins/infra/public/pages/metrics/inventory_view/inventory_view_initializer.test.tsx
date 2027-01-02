/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { render, screen } from '@testing-library/react';
import { createMemoryHistory } from 'history';
import { Router } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@kbn/react-query';
import { staticInventoryViewAttributes } from '../../../../common/inventory_views';
import { useInventoryViewsContext } from './hooks/use_inventory_views';
import { useWaffleTime } from './hooks/use_waffle_time';
import { InventoryViewInitializer } from './inventory_view_initializer';

const mockUseSourceContext = jest.fn();
const mockGetInventoryView = jest.fn(async (id: string) => ({
  id,
  attributes: { ...staticInventoryViewAttributes, time: 123 },
}));

jest.mock('../../../containers/metrics_source', () => ({
  useSourceContext: () => mockUseSourceContext(),
}));

jest.mock('../../../hooks/use_kibana', () => ({
  useKibanaContextForPlugin: () => ({
    services: {
      inventoryViews: { getClient: async () => ({ getInventoryView: mockGetInventoryView }) },
    },
  }),
}));

jest.mock('../../../hooks/use_saved_views_notifier', () => ({
  useSavedViewsNotifier: () => ({}),
}));

jest.mock('../../../hooks/use_kibana_timefilter_time', () => ({
  useKibanaTimefilterTime: () => [() => ({ to: 'now' })],
}));

jest.mock('@kbn/observability-shared-plugin/public', () => ({
  ...jest.requireActual('@kbn/observability-shared-plugin/public'),
  useUiTracker: () => jest.fn(),
}));

const ViewTime = () => {
  const { currentView } = useInventoryViewsContext();
  const { currentTime } = useWaffleTime();
  return <span>{`${currentView?.id} at ${currentTime}`}</span>;
};

const renderInventory = (search = '') => {
  const history = createMemoryHistory({ initialEntries: [`/inventory${search}`] });
  const client = new QueryClient();
  const page = () => (
    <QueryClientProvider client={client}>
      <Router history={history}>
        <InventoryViewInitializer>
          <ViewTime />
        </InventoryViewInitializer>
      </Router>
    </QueryClientProvider>
  );
  const { rerender } = render(page());
  return { history, refresh: () => rerender(page()) };
};

describe('InventoryViewInitializer', () => {
  const loaded = {
    source: { configuration: { inventoryDefaultView: 'starred' } },
    isLoading: false,
  };

  beforeEach(() => {
    mockGetInventoryView.mockClear();
    mockUseSourceContext.mockReturnValue(loaded);
  });

  it('waits for the space configuration before writing or fetching the default', async () => {
    mockUseSourceContext.mockReturnValue({ isLoading: true });
    const { history, refresh } = renderInventory('?other=value');
    expect(history.location.search).toBe('?other=value');
    expect(mockGetInventoryView).not.toHaveBeenCalled();

    mockUseSourceContext.mockReturnValue(loaded);
    refresh();
    await screen.findByText('starred at 123');
    expect(mockGetInventoryView.mock.calls).toEqual([['starred']]);
    expect(history.location.search).toContain('inventoryViewId=starred');
  });

  it.each([
    ['', 'starred'],
    ['&inventoryViewId=custom', 'custom'],
    ["&inventoryViewId='0'", '0'],
  ])('preserves explicit time with view parameters %s', async (view, expectedId) => {
    renderInventory(`?waffleTime=(currentTime:456,isAutoReloading:!f)${view}`);
    await screen.findByText(`${expectedId} at 456`);
    expect(mockGetInventoryView).toHaveBeenCalledWith(expectedId);
  });

  it('falls back to the system view when loading the source fails', async () => {
    mockUseSourceContext.mockReturnValue({ isLoading: false, error: 'failed' });
    renderInventory();
    await screen.findByText('0 at 123');
    expect(mockGetInventoryView).toHaveBeenCalledWith('0');
  });
});
