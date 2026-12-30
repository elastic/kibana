/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React, { useEffect, useState } from 'react';
import { createMemoryHistory } from 'history';
import moment from 'moment';
import { act, fireEvent, render, screen } from '@testing-library/react';
import type { Filter } from '@kbn/es-query';
import type { DataView } from '@kbn/data-views-plugin/public';
import type { Toast } from '@kbn/core/public';
import { coreMock } from '@kbn/core/public/mocks';
import type { StatefulSearchBarProps } from '@kbn/unified-search-plugin/public';
import { unifiedSearchPluginMock } from '@kbn/unified-search-plugin/public/mocks';
import type { EntityInventoryEntityCategory } from '../../../types';
import { ENTITY_INVENTORY_APP_NAME, ENTITY_INVENTORY_MAX_TIME_RANGE_DAYS } from '../../constants';
import { createPublicConfigMock, MockEntityInventoryProvider } from '../../../mocks';
import { QUICK_RANGES } from './quick_ranges';
import {
  MAX_TIME_RANGE_HINT,
  SEARCH_BAR_PLACEHOLDERS,
  TIME_RANGE_NOT_ALLOWED_TOAST_TITLE,
} from '../../translations';
import { EntityInventorySearchBar } from './search_bar';

const mockDataView = jest.fn((): DataView | undefined => undefined);
jest.mock('../../hooks/use_entity_inventory_data_view', () => ({
  useEntityInventoryDataView: () => ({ dataView: mockDataView() }),
}));

// Mirrors the real SearchBar: the picker keeps its own state, resynced only when the range props change.
const MockSearchBar = jest.fn(({ dateRangeFrom, onQuerySubmit }: StatefulSearchBarProps) => {
  const [pickerFrom, setPickerFrom] = useState(dateRangeFrom);
  useEffect(() => setPickerFrom(dateRangeFrom), [dateRangeFrom]);

  return (
    <>
      <button
        data-test-subj="mockSearchBarPick7d"
        data-picker-from={pickerFrom}
        onClick={() => {
          setPickerFrom('now-7d');
          onQuerySubmit?.({ dateRange: { from: 'now-7d', to: 'now' } });
        }}
      />
      <button data-test-subj="mockSearchBarDraft2h" onClick={() => setPickerFrom('now-2h')} />
    </>
  );
});

const lastSearchBarProps = (): StatefulSearchBarProps => {
  const { calls } = MockSearchBar.mock;
  return calls[calls.length - 1][0];
};

const renderSearchBar = (
  entityCategory: EntityInventoryEntityCategory = 'all',
  { timeRangeLimitDisabled = false } = {}
) => {
  const unifiedSearch = unifiedSearchPluginMock.createStartContract();
  unifiedSearch.ui.SearchBar = MockSearchBar;
  const config = createPublicConfigMock({ timeRangeLimitDisabled });
  const services = { ...coreMock.createStart(), unifiedSearch, config };
  const history = createMemoryHistory();
  const searchBar = (category: EntityInventoryEntityCategory) => (
    <MockEntityInventoryProvider entityCategory={category} services={services} history={history}>
      <EntityInventorySearchBar />
    </MockEntityInventoryProvider>
  );
  const { rerender } = render(searchBar(entityCategory));

  return {
    changeCategory: (category: EntityInventoryEntityCategory) => rerender(searchBar(category)),
    toasts: services.notifications.toasts,
  };
};

const changeRange = (from: string, to = 'now') =>
  act(() => {
    lastSearchBarProps().onQueryChange?.({ dateRange: { from, to } });
  });

const LIMIT_TOAST = { title: TIME_RANGE_NOT_ALLOWED_TOAST_TITLE };

describe('EntityInventorySearchBar', () => {
  beforeEach(() => {
    MockSearchBar.mockClear();
    mockDataView.mockReturnValue(undefined);
  });

  it('gives the data view of the scope to the search bar', () => {
    const dataView = { title: 'metrics-*' } as DataView;
    mockDataView.mockReturnValue(dataView);

    renderSearchBar();

    expect(lastSearchBarProps().indexPatterns).toEqual([dataView]);
  });

  it('renders a controlled unified search bar with the legacy date picker', () => {
    renderSearchBar();

    expect(lastSearchBarProps()).toEqual(
      expect.objectContaining({
        appName: ENTITY_INVENTORY_APP_NAME,
        enableDateRangePicker: false,
        useDefaultBehaviors: false,
        showDatePicker: true,
        showFilterBar: true,
        hiddenFilterPanelOptions: ['pinFilter'],
        showQueryInput: true,
        showQueryMenu: true,
        showSavedQueryControls: false,
        dateRangeFrom: 'now-15m',
        dateRangeTo: 'now',
        filters: [],
        query: { language: 'kuery', query: '' },
        indexPatterns: undefined,
      })
    );
    expect(lastSearchBarProps().allowSavingQueries).toBeFalsy();
  });

  it('limits the legacy date picker to the maximum time range', () => {
    renderSearchBar();

    const { minDate, commonlyUsedRanges } = lastSearchBarProps().legacyDatePickerProps ?? {};
    const expectedMinDate = moment().subtract(ENTITY_INVENTORY_MAX_TIME_RANGE_DAYS, 'days');

    expect(Math.abs(moment(minDate).diff(expectedMinDate))).toBeLessThan(5000);
    expect(commonlyUsedRanges).toEqual(QUICK_RANGES);
  });

  it('does not limit the date picker when the time range limit is disabled', () => {
    renderSearchBar('all', { timeRangeLimitDisabled: true });

    expect(lastSearchBarProps().legacyDatePickerProps).toBeUndefined();
    expect(screen.queryByTestId('entityInventoryMaxTimeRangeHint')).toBeNull();
  });

  it('keeps an over-limit submission when the time range limit is disabled', () => {
    renderSearchBar('all', { timeRangeLimitDisabled: true });

    fireEvent.click(screen.getByTestId('mockSearchBarPick7d'));

    expect(lastSearchBarProps().dateRangeFrom).toBe('now-7d');
    expect(screen.getByTestId('mockSearchBarPick7d')).toHaveAttribute('data-picker-from', 'now-7d');
  });

  it.each(['all', 'hosts', 'kubernetes'] as const)(
    'uses the %s placeholder for the entity category',
    (entityCategory) => {
      renderSearchBar(entityCategory);

      expect(lastSearchBarProps().placeholder).toBe(SEARCH_BAR_PLACEHOLDERS[entityCategory]);
    }
  );

  it('renders the maximum time range hint', () => {
    renderSearchBar();

    expect(screen.getByTestId('entityInventoryMaxTimeRangeHint')).toHaveTextContent(
      MAX_TIME_RANGE_HINT
    );
  });

  it('keeps the previous range in the search bar after an over-limit submission', () => {
    renderSearchBar();
    const previousFrom = lastSearchBarProps().dateRangeFrom;

    fireEvent.click(screen.getByTestId('mockSearchBarPick7d'));

    expect(lastSearchBarProps().dateRangeFrom).toBe(previousFrom);
    expect(screen.getByTestId('mockSearchBarPick7d')).toHaveAttribute(
      'data-picker-from',
      previousFrom
    );
  });

  it('resets the picker to the previous range when the same over-limit submission is repeated', () => {
    renderSearchBar();
    const previousFrom = lastSearchBarProps().dateRangeFrom;

    fireEvent.click(screen.getByTestId('mockSearchBarPick7d'));
    fireEvent.click(screen.getByTestId('mockSearchBarPick7d'));

    expect(screen.getByTestId('mockSearchBarPick7d')).toHaveAttribute(
      'data-picker-from',
      previousFrom
    );
  });

  it('shows the committed range again when the entity category changes', () => {
    const { changeCategory } = renderSearchBar('hosts');
    const committedFrom = lastSearchBarProps().dateRangeFrom;
    fireEvent.click(screen.getByTestId('mockSearchBarDraft2h'));
    expect(screen.getByTestId('mockSearchBarPick7d')).toHaveAttribute('data-picker-from', 'now-2h');

    changeCategory('all');

    expect(screen.getByTestId('mockSearchBarPick7d')).toHaveAttribute(
      'data-picker-from',
      committedFrom
    );
  });

  it('keeps the draft of the picker while the entity category stays the same', () => {
    const { changeCategory } = renderSearchBar('hosts');
    fireEvent.click(screen.getByTestId('mockSearchBarDraft2h'));

    changeCategory('hosts');

    expect(screen.getByTestId('mockSearchBarPick7d')).toHaveAttribute('data-picker-from', 'now-2h');
  });

  it('updates the filters passed to the search bar', () => {
    renderSearchBar();
    const filters: Filter[] = [{ meta: { key: 'host.name' }, query: { match_all: {} } }];

    act(() => {
      lastSearchBarProps().onFiltersUpdated?.(filters);
    });

    expect(lastSearchBarProps().filters).toEqual(filters);
  });

  describe('the toast for a range over the limit', () => {
    it('shows the toast of the submission as soon as the picker goes over the limit, before any submission', () => {
      const { toasts } = renderSearchBar();

      changeRange('now-5d');

      expect(toasts.addWarning).toHaveBeenCalledTimes(1);
      expect(toasts.addWarning).toHaveBeenCalledWith(LIMIT_TOAST);
    });

    it('shows no toast while the range is within the limit', () => {
      const { toasts } = renderSearchBar();

      changeRange('now-2h');

      expect(toasts.addWarning).not.toHaveBeenCalled();
    });

    it('shows no toast when the time range limit is disabled', () => {
      const { toasts } = renderSearchBar('all', { timeRangeLimitDisabled: true });

      changeRange('now-5d');

      expect(toasts.addWarning).not.toHaveBeenCalled();
    });

    it('does not show it again while the query is edited with the same range in the picker', () => {
      const { toasts } = renderSearchBar();

      changeRange('now-5d');
      changeRange('now-5d');

      expect(toasts.addWarning).toHaveBeenCalledTimes(1);
    });

    it('removes the toast when a range within the limit is submitted, as a quick range is', () => {
      const { toasts } = renderSearchBar();
      const toast = { id: 'limit' } as Toast;
      toasts.addWarning.mockReturnValueOnce(toast);
      changeRange('now-5d');

      act(() => {
        lastSearchBarProps().onQuerySubmit?.({ dateRange: { from: 'now-24h', to: 'now' } });
      });

      expect(toasts.remove).toHaveBeenCalledWith(toast);
      expect(toasts.addWarning).toHaveBeenCalledTimes(1);
    });

    it('leaves only the toast of the submission when an over-limit range is submitted', () => {
      const { toasts } = renderSearchBar();
      const toast = { id: 'limit' } as Toast;
      toasts.addWarning.mockReturnValueOnce(toast);
      changeRange('now-5d');

      fireEvent.click(screen.getByTestId('mockSearchBarPick7d'));

      expect(toasts.remove).toHaveBeenCalledTimes(1);
      expect(toasts.remove).toHaveBeenCalledWith(toast);
      expect(toasts.addWarning).toHaveBeenCalledTimes(2);
      expect(toasts.addWarning).toHaveBeenLastCalledWith(LIMIT_TOAST);
    });

    it('removes the toast when the entity category changes, as the picker shows the committed range again', () => {
      const { toasts, changeCategory } = renderSearchBar('hosts');
      const toast = { id: 'limit' } as Toast;
      toasts.addWarning.mockReturnValueOnce(toast);
      changeRange('now-5d');

      changeCategory('all');

      expect(toasts.remove).toHaveBeenCalledWith(toast);
    });
  });
});
