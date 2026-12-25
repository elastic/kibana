/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { mockObservables } from '../../containers/mock';
import type { ObservablesList } from './use_observables_list';

/** A first page holding `mockObservables`, with every control a mock. */
export const createObservablesListMock = (
  overrides: Partial<ObservablesList> = {}
): ObservablesList => ({
  observables: mockObservables,
  total: mockObservables.length,
  isFiltered: false,
  searchMatchesNone: false,
  pageIndex: 0,
  pageSize: 50,
  sort: { field: 'createdAt', direction: 'desc' },
  selectedTypeKeys: [],
  hasPreviousPage: false,
  hasNextPage: false,
  isLoading: false,
  isFetching: false,
  isPreviousData: false,
  isError: false,
  goToPreviousPage: jest.fn(),
  goToNextPage: jest.fn(),
  setPageSize: jest.fn(),
  setSort: jest.fn(),
  setSelectedTypeKeys: jest.fn(),
  ...overrides,
});
