/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import type { CoreStart } from '@kbn/core/public';
import type { Filter } from '@kbn/es-query';
import type { FilterManager, TimefilterContract } from '@kbn/data-plugin/public';
import { createFilterAction } from './apply_filter_action';
import { getIndexPatterns } from '../../services';

jest.mock('../../services', () => ({ getIndexPatterns: jest.fn() }));
jest.mock('@kbn/react-kibana-mount', () => ({ toMountPoint: jest.fn((element) => element) }));
jest.mock('./apply_filter_popover_content', () => ({ ApplyFiltersPopoverContent: () => null }));

const getFilter = (index: string, key: string): Filter => ({
  meta: { index, type: 'phrase', key, params: { query: 'a' } },
  query: { match_phrase: { [key]: 'a' } },
});

describe('createFilterAction', () => {
  const dataView = { id: 'logs-data-view', fields: [] };
  const get = jest.fn();
  const addFilters = jest.fn();
  const openModal = jest.fn();

  const execute = (filters: Filter[]) => {
    const action = createFilterAction(
      { addFilters, getFilters: () => [] } as unknown as FilterManager,
      {} as TimefilterContract,
      { overlays: { openModal } } as unknown as CoreStart
    );
    return action.execute({ filters } as never);
  };

  beforeEach(() => {
    jest.clearAllMocks();
    (getIndexPatterns as jest.Mock).mockReturnValue({ get });
    // the user submits the selection after the modal is shown
    openModal.mockImplementation((content) => {
      setTimeout(() => content.props.onSubmit(content.props.filters));
      return { close: jest.fn() };
    });
  });

  it('adds a single filter without asking for its data view', async () => {
    await execute([getFilter('esql-dataset-id', 'size_class')]);

    expect(get).not.toHaveBeenCalled();
    expect(openModal).not.toHaveBeenCalled();
    expect(addFilters).toHaveBeenCalledTimes(1);
  });

  it('shows the selection of several filters when the index of one is not a data view', async () => {
    get.mockImplementation(async (id: string) => {
      if (id === 'logs-data-view') return dataView;
      throw new Error('Could not locate that data view');
    });
    const filters = [
      getFilter('logs-data-view', 'extension'),
      getFilter('esql-dataset-id', 'size'),
    ];

    await execute(filters);

    expect(openModal).toHaveBeenCalledTimes(1);
    // only the data views that exist are given, and the filters are still applied
    expect(openModal.mock.calls[0][0].props.indexPatterns).toEqual([dataView]);
    expect(addFilters).toHaveBeenCalledWith(filters);
  });
});
