/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { act, renderHook } from '@testing-library/react';

import {
  OBSERVABLE_TYPE_FILE_PATH,
  OBSERVABLE_TYPE_HOSTNAME,
  OBSERVABLE_TYPE_IPV4,
} from '../../../common/constants';
import type { SimilarCaseUI } from '../../../common/ui/types';
import { mockCase } from '../../containers/mock';
import {
  DEFAULT_SHARED_OBSERVABLES_PAGE_SIZE,
  getTotalShared,
  useSharedObservablesList,
} from './use_shared_observables_list';

const ip = (value: string) => ({
  typeKey: OBSERVABLE_TYPE_IPV4.key,
  typeLabel: OBSERVABLE_TYPE_IPV4.label,
  value,
});

const host = (value: string) => ({
  typeKey: OBSERVABLE_TYPE_HOSTNAME.key,
  typeLabel: OBSERVABLE_TYPE_HOSTNAME.label,
  value,
});

const filePath = (value: string) => ({
  typeKey: OBSERVABLE_TYPE_FILE_PATH.key,
  typeLabel: OBSERVABLE_TYPE_FILE_PATH.label,
  value,
});

const ips = (count: number) => Array.from({ length: count }, (_, index) => ip(`10.0.0.${index}`));

const similarCase = (similarities: SimilarCaseUI['similarities']): SimilarCaseUI => ({
  ...mockCase,
  similarities,
});

const renderList = (theCase: SimilarCaseUI, searchTerm = '') =>
  renderHook(
    ({ search, similar }: { search: string; similar: SimilarCaseUI }) =>
      useSharedObservablesList({
        sourceCaseId: 'source-case-id',
        similarCase: similar,
        searchTerm: search,
      }),
    { initialProps: { search: searchTerm, similar: theCase } }
  );

const values = (observables: Array<{ value: string }>) => observables.map(({ value }) => value);

describe('useSharedObservablesList', () => {
  it('starts on the first page, sized like the observables tab', () => {
    const { result } = renderList(similarCase({ observables: ips(30), totalObservables: 30 }));

    expect(result.current.pageIndex).toBe(0);
    expect(result.current.pageSize).toBe(DEFAULT_SHARED_OBSERVABLES_PAGE_SIZE);
    expect(result.current.observables).toHaveLength(DEFAULT_SHARED_OBSERVABLES_PAGE_SIZE);
    expect(result.current.total).toBe(30);
    expect(result.current.hasPreviousPage).toBe(false);
    expect(result.current.hasNextPage).toBe(true);
  });

  it('pages forward and back', () => {
    const { result } = renderList(similarCase({ observables: ips(30), totalObservables: 30 }));

    act(() => result.current.goToNextPage());

    expect(result.current.pageIndex).toBe(1);
    expect(values(result.current.observables)).toEqual(values(ips(30).slice(25)));
    expect(result.current.hasNextPage).toBe(false);

    act(() => result.current.goToNextPage());
    expect(result.current.pageIndex).toBe(1);

    act(() => result.current.goToPreviousPage());
    expect(result.current.pageIndex).toBe(0);
  });

  it('filters by type', () => {
    const { result } = renderList(
      similarCase({ observables: [ip('10.0.0.8'), host('ws-1'), ip('10.0.0.9')] })
    );

    act(() => result.current.setSelectedTypeKeys([OBSERVABLE_TYPE_HOSTNAME.key]));

    expect(values(result.current.observables)).toEqual(['ws-1']);
    expect(result.current.total).toBe(1);
  });

  it('matches values that contain the search, ignoring case, as the list route does', () => {
    const { result } = renderList(
      similarCase({ observables: [host('WS-1'), host('ws-12'), host('srv-ws-1'), host('ws-2')] }),
      'ws-1'
    );

    expect(values(result.current.observables)).toEqual(['WS-1', 'ws-12', 'srv-ws-1']);
  });

  it.each([
    // Lowercasing the value would turn İ into "i̇" and match a search for i.
    ['/srv/İzmir.log', '/srv/i', false],
    // Lowercasing the value would turn its Σ into a final ς, which a search with σ misses.
    ['C:\\ΑΣ\\x.exe', 'c:\\ασ', true],
  ])('matches %j with the search %j as the list route does: %s', (value, search, matches) => {
    const { result } = renderList(similarCase({ observables: [filePath(value)] }), search);

    expect(values(result.current.observables)).toEqual(matches ? [value] : []);
  });

  it('goes back to the first page when the search, filter or page size changes', () => {
    const theCase = similarCase({ observables: ips(30), totalObservables: 30 });
    const { result, rerender } = renderList(theCase);

    act(() => result.current.goToNextPage());
    expect(result.current.pageIndex).toBe(1);
    rerender({ search: '10.0.0.2', similar: theCase });
    expect(result.current.pageIndex).toBe(0);

    act(() => result.current.setSelectedTypeKeys([OBSERVABLE_TYPE_IPV4.key]));
    act(() => result.current.goToNextPage());
    act(() => result.current.setPageSize(10));
    expect(result.current.pageIndex).toBe(0);
    expect(result.current.observables).toHaveLength(10);
  });

  it('does not return to the page an earlier search was on', () => {
    const theCase = similarCase({ observables: ips(30), totalObservables: 30 });
    const { result, rerender } = renderList(theCase);

    act(() => result.current.goToNextPage());
    expect(result.current.pageIndex).toBe(1);

    rerender({ search: '10.0.0.2', similar: theCase });
    rerender({ search: '', similar: theCase });

    expect(result.current.pageIndex).toBe(0);
    expect(values(result.current.observables)).toEqual(values(ips(30).slice(0, 25)));
  });

  it('steps back to the last page when a refetch leaves fewer observables', () => {
    const { result, rerender } = renderList(
      similarCase({ observables: ips(30), totalObservables: 30 })
    );

    act(() => result.current.goToNextPage());
    expect(result.current.pageIndex).toBe(1);

    rerender({ search: '', similar: similarCase({ observables: ips(20), totalObservables: 20 }) });

    expect(result.current.pageIndex).toBe(0);
    expect(result.current.observables).toHaveLength(20);
    expect(result.current.hasPreviousPage).toBe(false);
  });

  it('says the list is partial when more observables are shared than listed', () => {
    const { result } = renderList(similarCase({ observables: ips(3), totalObservables: 4353 }));

    expect(result.current.totalShared).toBe(4353);
    expect(result.current.reachable).toBe(3);
    expect(result.current.isPartial).toBe(true);
  });

  it('is complete when every shared observable is listed', () => {
    const { result } = renderList(similarCase({ observables: ips(3), totalObservables: 3 }));

    expect(result.current.isPartial).toBe(false);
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
