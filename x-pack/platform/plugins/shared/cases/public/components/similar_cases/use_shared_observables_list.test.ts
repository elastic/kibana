/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { act, renderHook } from '@testing-library/react';

import { OBSERVABLE_TYPE_HOSTNAME, OBSERVABLE_TYPE_IPV4 } from '../../../common/constants';
import type { FindObservablesResponse } from '../../../common/types/api';
import type { Observable } from '../../../common/types/domain';
import type { SimilarCaseUI } from '../../../common/ui/types';
import { useGetCaseConfiguration } from '../../containers/configure/use_get_case_configuration';
import { mockCase, observableTypesMock } from '../../containers/mock';
import { useFindCaseObservables } from '../../containers/use_find_case_observables';
import { useCaseConfigureResponse } from '../configure_cases/__mock__';
import {
  DEFAULT_SHARED_OBSERVABLES_PAGE_SIZE,
  getTotalShared,
  useSharedObservablesList,
} from './use_shared_observables_list';

jest.mock('../../containers/use_find_case_observables');
jest.mock('../../containers/configure/use_get_case_configuration');

const useFindCaseObservablesMock = useFindCaseObservables as jest.Mock;
const useGetCaseConfigurationMock = useGetCaseConfiguration as jest.Mock;

const SOURCE_CASE_ID = 'source-case-id';
const SIMILAR_CASE_ID = 'similar-case-id';

const observable = (typeKey: string, value: string): Observable => ({
  id: `${typeKey}:${value}`,
  typeKey,
  value,
  description: null,
  createdAt: '2026-12-01T00:00:00.000Z',
  updatedAt: null,
});

const ipObservable = (value: string) => observable(OBSERVABLE_TYPE_IPV4.key, value);

const listed = (value: string) => ({
  typeKey: OBSERVABLE_TYPE_IPV4.key,
  typeLabel: OBSERVABLE_TYPE_IPV4.label,
  value,
});

const ips = (count: number) =>
  Array.from({ length: count }, (_, index) => listed(`10.0.0.${index}`));

const similarCase = (similarities: SimilarCaseUI['similarities']): SimilarCaseUI => ({
  ...mockCase,
  id: SIMILAR_CASE_ID,
  similarities,
});

const queryResult = (
  data: FindObservablesResponse | undefined,
  overrides: Record<string, unknown> = {}
) => ({
  data,
  isInitialLoading: false,
  isFetching: false,
  isError: false,
  isPreviousData: false,
  ...overrides,
});

const lastRequest = () => useFindCaseObservablesMock.mock.calls.at(-1)?.[0];

const renderList = (searchTerm = '') =>
  renderHook(
    ({ search }: { search: string }) =>
      useSharedObservablesList({
        sourceCaseId: SOURCE_CASE_ID,
        similarCase: similarCase({ observables: ips(3), totalObservables: 4353 }),
        searchTerm: search,
      }),
    { initialProps: { search: searchTerm } }
  );

describe('useSharedObservablesList', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    useGetCaseConfigurationMock.mockReturnValue(useCaseConfigureResponse);
    useFindCaseObservablesMock.mockReturnValue(
      queryResult({
        observables: [ipObservable('10.0.0.8'), observable(OBSERVABLE_TYPE_HOSTNAME.key, 'ws-1')],
        total: 60,
        cursor: 'page-2',
      })
    );
  });

  it('requests the observables of the similar case that the source case also holds, newest first', () => {
    renderList();

    expect(lastRequest()).toEqual({
      caseId: SIMILAR_CASE_ID,
      params: {
        perPage: DEFAULT_SHARED_OBSERVABLES_PAGE_SIZE,
        inCommonWithCaseId: SOURCE_CASE_ID,
        sortField: 'createdAt',
        sortOrder: 'desc',
      },
      enabled: true,
    });
  });

  it('returns the page with type labels, the matching total and how many the cases share', () => {
    const { result } = renderList();

    expect(result.current.observables).toEqual([
      listed('10.0.0.8'),
      {
        typeKey: OBSERVABLE_TYPE_HOSTNAME.key,
        typeLabel: OBSERVABLE_TYPE_HOSTNAME.label,
        value: 'ws-1',
      },
    ]);
    expect(result.current.total).toBe(60);
    expect(result.current.totalShared).toBe(4353);
    expect(result.current.hasNextPage).toBe(true);
  });

  it('labels custom types from the configuration, and types deleted since as deleted', () => {
    const [customType] = observableTypesMock;
    useGetCaseConfigurationMock.mockReturnValue({
      ...useCaseConfigureResponse,
      data: { ...useCaseConfigureResponse.data, observableTypes: observableTypesMock },
    });
    useFindCaseObservablesMock.mockReturnValue(
      queryResult({
        observables: [observable(customType.key, 'E-1'), observable('deleted-type', 'E-2')],
        total: 2,
        cursor: null,
      })
    );

    const { result } = renderList();

    expect(result.current.observables.map(({ typeLabel }) => typeLabel)).toEqual([
      customType.label,
      'Deleted type',
    ]);
  });

  it('pages with the cursor the server returns', () => {
    const { result } = renderList();

    act(() => result.current.goToNextPage());

    expect(result.current.pageIndex).toBe(1);
    expect(lastRequest().params).toEqual(
      expect.objectContaining({ inCommonWithCaseId: SOURCE_CASE_ID, cursor: 'page-2' })
    );
  });

  it('sends the search and the type filter, starting over on the first page', () => {
    const { result, rerender } = renderList();

    act(() => result.current.goToNextPage());
    rerender({ search: 'ws-' });
    act(() => result.current.setSelectedTypeKeys([OBSERVABLE_TYPE_HOSTNAME.key]));

    expect(result.current.pageIndex).toBe(0);
    expect(lastRequest().params).toEqual({
      perPage: DEFAULT_SHARED_OBSERVABLES_PAGE_SIZE,
      inCommonWithCaseId: SOURCE_CASE_ID,
      sortField: 'createdAt',
      sortOrder: 'desc',
      typeKeys: [OBSERVABLE_TYPE_HOSTNAME.key],
      search: 'ws-',
    });
  });

  it('is loading until both the page and the configuration load', () => {
    useGetCaseConfigurationMock.mockReturnValue({ ...useCaseConfigureResponse, isLoading: true });
    const { result, rerender } = renderList();

    expect(result.current.isLoading).toBe(true);

    useGetCaseConfigurationMock.mockReturnValue(useCaseConfigureResponse);
    useFindCaseObservablesMock.mockReturnValue(
      queryResult(undefined, { isInitialLoading: true, isFetching: true })
    );
    rerender({ search: '' });

    expect(result.current.isLoading).toBe(true);
    expect(result.current.isFetching).toBe(true);
  });

  it('reports a failed request', () => {
    useFindCaseObservablesMock.mockReturnValue(queryResult(undefined, { isError: true }));

    const { result } = renderList();

    expect(result.current.isError).toBe(true);
    expect(result.current.observables).toEqual([]);
    expect(result.current.total).toBe(0);
  });
});

describe('getTotalShared', () => {
  it('uses the total', () => {
    expect(getTotalShared({ observables: ips(2), totalObservables: 40 })).toBe(40);
  });

  it('counts the listed observables without a total, or when the total is smaller', () => {
    expect(getTotalShared({ observables: ips(2) })).toBe(2);
    expect(getTotalShared({ observables: ips(3), totalObservables: 1 })).toBe(3);
  });
});
