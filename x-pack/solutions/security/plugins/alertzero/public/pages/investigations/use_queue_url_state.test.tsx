/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { act, renderHook } from '@testing-library/react';
import { Router } from '@kbn/shared-ux-router';
import { createMemoryHistory, type MemoryHistory } from 'history';
import { useQueueUrlState } from './use_queue_url_state';

const setup = (initialEntry: string = '/') => {
  const history = createMemoryHistory({ initialEntries: [initialEntry] });
  const wrapper: React.FC<React.PropsWithChildren<{}>> = ({ children }) => (
    <Router history={history}>{children}</Router>
  );
  return { history, ...renderHook(() => useQueueUrlState(), { wrapper }) };
};

const entryCount = (history: MemoryHistory): number => history.length;

describe('useQueueUrlState', () => {
  it('reads the state from the URL', () => {
    const { result } = setup('/?severity=high&page=2');

    expect(result.current.state).toMatchObject({ severity: ['high'], page: 2 });
  });

  it('writes a filter to the URL and returns to the first page, without a history entry', () => {
    const { result, history } = setup('/?page=3');

    act(() => result.current.setFilters({ status: ['closed'] }));

    expect(history.location.search).toBe('?status=closed');
    expect(result.current.state).toMatchObject({ status: ['closed'], page: 1 });
    expect(entryCount(history)).toBe(1);
  });

  it('keeps the open flyout in the URL when a filter changes', () => {
    const { result, history } = setup('/?selectedConversationId=c1');

    act(() => result.current.setFilters({ assignee: ['me'] }));

    expect(history.location.search).toBe('?selectedConversationId=c1&assignee=me');
  });

  it('composes two updates made in one tick', () => {
    const { result, history } = setup();

    act(() => {
      result.current.setFilters({ severity: ['high'] });
      result.current.setFilters({ status: ['closed'] });
    });

    expect(history.location.search).toBe('?status=closed&severity=high');
  });

  it('changes the sort and returns to the first page', () => {
    const { result, history } = setup('/?page=2');

    act(() => result.current.setSort({ sortField: 'created_at', sortOrder: 'asc' }));

    expect(history.location.search).toBe('?sort_field=created_at&sort_order=asc');
  });

  it('pages without touching the filters', () => {
    const { result, history } = setup('/?severity=high');

    act(() => result.current.setPaging({ page: 2, perPage: 25 }));

    expect(history.location.search).toBe('?severity=high&page=2&per_page=25');
  });

  it('opens a whole state as a navigation, so Back returns to the previous queue', () => {
    const { result, history } = setup('/?severity=high');

    act(() =>
      result.current.openState({ ...result.current.state, severity: [], assignee: ['none'] })
    );
    expect(history.location.search).toBe('?assignee=none');
    expect(entryCount(history)).toBe(2);

    act(() => history.goBack());
    expect(result.current.state.severity).toEqual(['high']);
  });
});
