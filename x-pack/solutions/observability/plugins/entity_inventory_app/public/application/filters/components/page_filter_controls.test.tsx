/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { createMemoryHistory } from 'history';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { coreMock } from '@kbn/core/public/mocks';
import type { EntityInventoryEntityCategory } from '../../../types';
import { createPublicConfigMock, MockEntityInventoryProvider } from '../../../mocks';
import { useEntityInventoryDataView } from '../../hooks/use_entity_inventory_data_view';
import { typesFixture as mockTypes } from '../../__fixtures__/types';
import { EntityInventoryPageFilterControls } from './page_filter_controls';

jest.mock('../../context/entity_types_context', () => ({
  useEntityTypes: () => ({ data: mockTypes, loading: false }),
}));
const mockUseAttributeValues = jest.fn();
jest.mock('../hooks/use_attribute_values', () => ({
  useAttributeValues: (params: unknown) => mockUseAttributeValues(params),
}));

// Reads the data view like the search bar does, from the same shared selection.
const DataViewProbe = () => {
  useEntityInventoryDataView();
  return null;
};

const renderControls = (entityCategory: EntityInventoryEntityCategory, initialEntry = '/') => {
  const history = createMemoryHistory({ initialEntries: [initialEntry] });
  const dataViewsCreate = jest.fn().mockResolvedValue({});
  const result = render(
    <MockEntityInventoryProvider
      entityCategory={entityCategory}
      services={{
        ...coreMock.createStart(),
        config: createPublicConfigMock(),
        dataViews: { create: dataViewsCreate },
      }}
      history={history}
    >
      <EntityInventoryPageFilterControls />
      <DataViewProbe />
    </MockEntityInventoryProvider>
  );
  return { history, dataViewsCreate, ...result };
};

describe('EntityInventoryPageFilterControls', () => {
  beforeEach(() => {
    mockUseAttributeValues.mockReset();
    mockUseAttributeValues.mockReturnValue({
      values: ['one', 'two'],
      invalidSelections: [],
      isLoading: false,
    });
  });

  it('shows the category filter on the all resources page', () => {
    renderControls('all');

    expect(screen.getByTestId('entityInventoryCategoryFilter')).toHaveTextContent('All categories');
  });

  it.each(['hosts', 'kubernetes'] as EntityInventoryEntityCategory[])(
    'hides the category filter on the %s page',
    (entityCategory) => {
      renderControls(entityCategory);

      expect(screen.queryByTestId('entityInventoryCategoryFilter')).not.toBeInTheDocument();
      expect(screen.getByTestId('entityInventoryFilterControls')).toBeInTheDocument();
    }
  );

  it('keeps the selection in the page search state', async () => {
    renderControls('all');

    await userEvent.click(screen.getByTestId('entityInventoryCategoryFilter'));
    await userEvent.click(await screen.findByText('Kubernetes'));

    expect(screen.getByTestId('entityInventoryCategoryFilter')).toHaveTextContent('Kubernetes');
    expect(screen.getByTestId('entityInventoryTypeFilter')).toBeInTheDocument();
  });

  describe('the query of the search bar', () => {
    const lastQuery = () =>
      mockUseAttributeValues.mock.calls[mockUseAttributeValues.mock.calls.length - 1][0].searchBar
        ?.query;

    it('narrows the values of the dropdowns', () => {
      renderControls('hosts', "/hosts?_a=(query:(language:kuery,query:'os.type: linux'))");

      expect(lastQuery()).toEqual({ language: 'kuery', query: 'os.type: linux' });
    });

    it('is an empty query when the search bar has none', () => {
      renderControls('hosts', '/hosts');

      expect(lastQuery()).toEqual({ language: 'kuery', query: '' });
    });
  });

  describe('the pills of the search bar', () => {
    const lastPills = () =>
      mockUseAttributeValues.mock.calls[mockUseAttributeValues.mock.calls.length - 1][0].searchBar
        ?.filters;

    it('narrow the values of the dropdowns', () => {
      renderControls(
        'hosts',
        '/hosts?_a=(filters:!((meta:(alias:!n,disabled:!f,key:host.name,negate:!f,params:(query:web-1),type:phrase),query:(match_phrase:(host.name:web-1)))))'
      );

      expect(lastPills()).toEqual([
        {
          meta: {
            alias: null,
            disabled: false,
            key: 'host.name',
            negate: false,
            params: { query: 'web-1' },
            type: 'phrase',
          },
          query: { match_phrase: { 'host.name': 'web-1' } },
        },
      ]);
    });

    it('are an empty list when the search bar has none', () => {
      renderControls('hosts', '/hosts');

      expect(lastPills()).toEqual([]);
    });
  });

  describe('a stale selection in the URL', () => {
    const CLEAR = 'entityInventoryClearFilters';

    it('does not offer to clear filters for an attribute that is not in the view', () => {
      renderControls('hosts', '/hosts?_a=(filterControls:(attributes:(not.in.the.view:!(x))))');

      expect(screen.queryByTestId(CLEAR)).not.toBeInTheDocument();
    });

    it('does not offer to clear filters for an attribute with no selected values', () => {
      renderControls('hosts', '/hosts?_a=(filterControls:(attributes:(os.type:!())))');

      expect(screen.queryByTestId(CLEAR)).not.toBeInTheDocument();
    });

    it('shows no category that does not exist', () => {
      renderControls('all', '/all?_a=(filterControls:(attributes:(),category:nope))');

      expect(screen.getByTestId('entityInventoryCategoryFilter')).toHaveTextContent(
        'All categories'
      );
      expect(screen.queryByTestId(CLEAR)).not.toBeInTheDocument();
    });

    it('shows no type that does not exist and keeps the valid category', () => {
      renderControls(
        'all',
        '/all?_a=(filterControls:(attributes:(),category:kubernetes,type:nope))'
      );

      expect(screen.getByTestId('entityInventoryCategoryFilter')).toHaveTextContent('Kubernetes');
      expect(screen.getByTestId('entityInventoryTypeFilter')).toHaveTextContent('All types');
      expect(screen.getByTestId(CLEAR)).toBeInTheDocument();
    });

    it('keeps offering to clear filters for a valid selection', () => {
      renderControls('hosts', '/hosts?_a=(filterControls:(attributes:(os.type:!(linux))))');

      expect(screen.getByTestId(CLEAR)).toBeInTheDocument();
    });

    it('removes a category that does not exist from the URL once the types are known', async () => {
      const { history } = renderControls(
        'all',
        '/all?_a=(filterControls:(attributes:(),category:nope))'
      );

      await waitFor(() => expect(history.location.search).not.toContain('nope'));
    });

    it('removes an attribute that is not in the view from the URL and keeps the valid ones', async () => {
      const { history } = renderControls(
        'hosts',
        '/hosts?_a=(filterControls:(attributes:(os.type:!(linux),not.in.the.view:!(x))))'
      );

      await waitFor(() => expect(history.location.search).not.toContain('not.in.the.view'));
      expect(history.location.search).toContain('os.type');
    });

    it('does not change the URL for a valid selection', async () => {
      const entry = '/hosts?_a=(filterControls:(attributes:(os.type:!(linux))))';
      const { history } = renderControls('hosts', entry);

      await waitFor(() => expect(history.location.search).toContain('os.type'));
      expect(`/hosts${history.location.search}`).toContain(
        'filterControls:(attributes:(os.type:!(linux)))'
      );
    });

    it('gives the data view the index patterns of every type when the category in the URL does not exist', async () => {
      const { dataViewsCreate } = renderControls(
        'all',
        '/all?_a=(filterControls:(attributes:(),category:nope))'
      );

      await waitFor(() => expect(dataViewsCreate).toHaveBeenCalled());
      const titles = dataViewsCreate.mock.calls.map(([spec]) => spec.title);
      expect(titles.at(-1)).toBe(
        [...new Set(mockTypes.flatMap(({ sources }) => sources.map((s) => s.indexPattern)))]
          .sort()
          .join(',')
      );
    });
  });
});
