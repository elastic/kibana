/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import React from 'react';
import { act, render, renderHook, screen } from '@testing-library/react';
import { ContentListProvider } from '../context';
import type { FindItemsResult, FindItemsParams } from '../datasource';
import type { SortingConfig } from '../features';
import { useContentListState } from './use_content_list_state';
import { CONTENT_LIST_ACTIONS } from './types';

describe('useContentListState', () => {
  const mockFindItems = jest.fn(async (_params: FindItemsParams): Promise<FindItemsResult> => ({
    items: [],
    total: 0,
  }));

  const createWrapper = () => {
    return ({ children, sorting }: { children: React.ReactNode; sorting?: SortingConfig }) => (
      <ContentListProvider
        id="test-list"
        labels={{ entity: 'item', entityPlural: 'items' }}
        dataSource={{ findItems: mockFindItems }}
        features={sorting && { sorting }}
      >
        {children}
      </ContentListProvider>
    );
  };

  beforeEach(() => {
    jest.clearAllMocks();
  });

  it('throws when used outside provider', () => {
    const consoleSpy = jest.spyOn(console, 'error').mockImplementation(() => {});

    expect(() => {
      renderHook(() => useContentListState());
    }).toThrow(
      'ContentListStateContext is missing. Ensure your component is wrapped with ContentListProvider.'
    );

    consoleSpy.mockRestore();
  });

  it('returns state, dispatch, and refetch when inside provider', () => {
    const { result } = renderHook(() => useContentListState(), {
      wrapper: createWrapper(),
    });

    expect(result.current).toHaveProperty('state');
    expect(result.current).toHaveProperty('dispatch');
    expect(result.current).toHaveProperty('refetch');
  });

  it('returns state with the expected shape', () => {
    const { result } = renderHook(() => useContentListState(), {
      wrapper: createWrapper(),
    });

    const { state } = result.current;

    // Client state — queryText is a plain string.
    expect(state).toHaveProperty('queryText');
    expect(typeof state.queryText).toBe('string');
    expect(state).toHaveProperty('sort');
    expect(state.sort).toHaveProperty('field');
    expect(state.sort).toHaveProperty('direction');

    // Query data.
    expect(state).toHaveProperty('items');
    expect(state).toHaveProperty('totalItems');
    expect(state).toHaveProperty('isLoading');
    expect(state).toHaveProperty('isFetching');
  });

  it('dispatch updates queryText via SET_QUERY', () => {
    const { result } = renderHook(() => useContentListState(), {
      wrapper: createWrapper(),
    });

    act(() => {
      result.current.dispatch({
        type: CONTENT_LIST_ACTIONS.SET_QUERY,
        payload: {
          queryText: 'test query',
        },
      });
    });

    expect(result.current.state.queryText).toBe('test query');
  });

  it('resolves the opening sort again when the provider remounts with a new key', () => {
    const withoutRecents: SortingConfig = { fields: [{ field: 'title', name: 'Name' }] };
    const withRecents: SortingConfig = {
      fields: [
        { field: 'title', name: 'Name' },
        { field: 'accessedAt', name: 'Recently viewed', allowedDirections: ['desc'] },
      ],
      initialSort: { field: 'accessedAt', direction: 'desc' },
    };

    const CurrentSort = () => {
      const { state } = useContentListState();
      return <output>{`${state.sort.field}:${state.sort.direction}`}</output>;
    };
    const Wrapper = createWrapper();
    const list = (key: string, sorting: SortingConfig) => (
      <Wrapper key={key} sorting={sorting}>
        <CurrentSort />
      </Wrapper>
    );

    const { rerender } = render(list('with-recents', withRecents));
    expect(screen.getByRole('status')).toHaveTextContent('accessedAt:desc');

    rerender(list('with-recents', withoutRecents));
    expect(screen.getByRole('status')).toHaveTextContent('accessedAt:desc');

    rerender(list('without-recents', withoutRecents));
    expect(screen.getByRole('status')).toHaveTextContent('title:asc');
  });

  it('provides dispatch as a function', () => {
    const { result } = renderHook(() => useContentListState(), {
      wrapper: createWrapper(),
    });

    expect(typeof result.current.dispatch).toBe('function');
  });

  it('provides refetch as a function', () => {
    const { result } = renderHook(() => useContentListState(), {
      wrapper: createWrapper(),
    });

    expect(typeof result.current.refetch).toBe('function');
  });
});
