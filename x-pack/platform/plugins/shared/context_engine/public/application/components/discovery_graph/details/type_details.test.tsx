/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { act, fireEvent, screen } from '@testing-library/react';
import React from 'react';
import { LIST_KI_SEARCH_DEBOUNCE_MS } from '../../ki/list/list_ki_search_box';
import { MAX_KI_PAGE_SIZE } from '../../../../../common/constants';
import type { KiListItem } from '../../../../../common/http_api/knowledge_indicators';
import type { useListKi } from '../../../hooks/use_list_ki';
import { toLayout } from '../graph/layout/pack_layout';
import type { DiscoveryLayout } from '../types';
import { TypeDetails } from './type_details';
import {
  AI_INDEX_ID,
  makeGroupNode,
  makeTypeNode,
  renderWithProviders,
} from '../graph/canvas/hover_card/test_utils';

const mockUseListKi = jest.fn<ReturnType<typeof useListKi>, [Parameters<typeof useListKi>[0]]>();

jest.mock('../../../hooks/use_list_ki', () => ({
  useListKi: (args: Parameters<typeof useListKi>[0]) => mockUseListKi(args),
}));

const group = makeGroupNode({ label: 'Entities', groupId: 'entity', id: 'group:entity' });
const type = makeTypeNode({
  groupId: 'entity',
  parentId: 'group:entity',
  label: 'Host',
  count: 728,
  key: 'entity:host',
});
const layoutWithGroup = toLayout([group, type]);

const mockKis = (
  items: Array<Pick<KiListItem, 'id' | 'index' | 'title' | 'updated_at'>>
): KiListItem[] =>
  items.map(({ id, index, title, updated_at: updatedAt }) => ({
    id,
    index,
    ...(title !== undefined ? { title } : {}),
    ...(updatedAt !== undefined ? { updated_at: updatedAt } : {}),
    status: 'active',
  }));

const listKiResult = (
  overrides: Partial<Omit<ReturnType<typeof useListKi>, 'refetch'>> & {
    refetch?: jest.Mock;
  } = {}
): ReturnType<typeof useListKi> => ({
  kis: mockKis([
    { id: 'proxy-us-east-17', index: 'idx-a', title: 'proxy-us-east-17' },
    {
      id: 'db-us-east-133',
      index: 'idx-b',
      title: 'db-us-east-133',
      updated_at: '2026-12-17T12:00:00.000Z',
    },
  ]),
  total: 2,
  summary: { total: 2, countsByType: [] },
  isLoading: false,
  isFetching: false,
  isPreviousData: false,
  error: undefined,
  refetch: jest.fn(),
  ...overrides,
});

const renderTypeDetails = (
  node: typeof type = type,
  layout: DiscoveryLayout = layoutWithGroup
): ReturnType<typeof renderWithProviders> =>
  renderWithProviders(<TypeDetails aiIndexId={AI_INDEX_ID} node={node} layout={layout} />);

const submitSearch = (value: string): void => {
  fireEvent.change(screen.getByTestId('contextListKiSearchBox'), { target: { value } });
  act(() => {
    jest.advanceTimersByTime(LIST_KI_SEARCH_DEBOUNCE_MS);
  });
};

describe('TypeDetails', () => {
  beforeEach(() => {
    mockUseListKi.mockReturnValue(listKiResult());
  });

  it('requests KIs with the same args as the discovery graph', () => {
    renderTypeDetails();

    expect(mockUseListKi).toHaveBeenCalledWith({
      aiIndexId: AI_INDEX_ID,
      type: type.key,
      size: MAX_KI_PAGE_SIZE,
    });
  });

  it('shows a skeleton while loading', () => {
    mockUseListKi.mockReturnValue(listKiResult({ isLoading: true }));

    renderTypeDetails();

    expect(screen.getByTestId('contextDiscoveryGraphDetailsTypeListSkeleton')).toBeInTheDocument();
    expect(screen.queryByTestId('contextDiscoveryGraphDetailsKiRow')).not.toBeInTheDocument();
  });

  it('shows an error message and hides the list when the request errors', () => {
    mockUseListKi.mockReturnValue(
      listKiResult({ error: new Error('network failure'), kis: [], total: 0 })
    );

    renderTypeDetails();

    expect(screen.getByTestId('contextDiscoveryGraphDetailsTypeError')).toHaveTextContent(
      'network failure'
    );
    expect(screen.queryByText('proxy-us-east-17')).not.toBeInTheDocument();
  });

  it('shows an empty message when there are no documents', () => {
    mockUseListKi.mockReturnValue(listKiResult({ kis: [], total: 0 }));

    renderTypeDetails();

    expect(screen.getByText('No Knowledge documents of this type yet.')).toBeInTheDocument();
  });

  it('shows the cap note only when total exceeds the page size', () => {
    mockUseListKi.mockReturnValue(
      listKiResult({
        total: MAX_KI_PAGE_SIZE + 1,
        summary: { total: MAX_KI_PAGE_SIZE + 1, countsByType: [] },
      })
    );

    renderTypeDetails();

    expect(screen.getByText(/most recent of 101/)).toBeInTheDocument();
  });

  it('omits the cap note when total is within the page size', () => {
    renderTypeDetails();

    expect(screen.queryByText(/most recent of/)).not.toBeInTheDocument();
  });

  it('does not render knowledge document rows as interactive buttons', () => {
    renderTypeDetails();

    const rows = screen.getAllByTestId('contextDiscoveryGraphDetailsKiRow');
    for (const row of rows) {
      expect(row).not.toHaveAttribute('role', 'button');
    }
  });

  it('shows updated relative time for rows with a valid updated_at', () => {
    renderTypeDetails();

    expect(screen.getByText(/Updated/)).toBeInTheDocument();
  });

  it('omits row meta when updated_at is missing', () => {
    mockUseListKi.mockReturnValue(
      listKiResult({
        kis: mockKis([{ id: 'no-date', index: 'idx', title: 'no-date-host' }]),
        total: 1,
      })
    );

    renderTypeDetails();

    expect(screen.getByText('no-date-host')).toBeInTheDocument();
    expect(screen.queryByText(/Updated/)).not.toBeInTheDocument();
  });

  it('hides the search box when the type has at most 10 documents', () => {
    const smallType = makeTypeNode({
      groupId: 'entity',
      parentId: 'group:entity',
      label: 'Host',
      count: 10,
      key: 'entity:host',
    });
    mockUseListKi.mockReturnValue(
      listKiResult({ total: 10, kis: [], summary: { total: 10, countsByType: [] } })
    );

    renderTypeDetails(smallType, layoutWithGroup);

    expect(screen.queryByTestId('contextListKiSearchBox')).not.toBeInTheDocument();
  });

  it('shows the search box when the type has more than 10 documents', () => {
    const largerType = makeTypeNode({
      groupId: 'entity',
      parentId: 'group:entity',
      label: 'Host',
      count: 11,
      key: 'entity:host',
    });

    renderTypeDetails(largerType, layoutWithGroup);

    expect(screen.getByTestId('contextListKiSearchBox')).toBeInTheDocument();
  });

  it('passes a trimmed query to useListKi after debounce and omits it when cleared', () => {
    jest.useFakeTimers();
    try {
      renderTypeDetails();
      mockUseListKi.mockClear();

      submitSearch('  foo  ');

      expect(mockUseListKi).toHaveBeenLastCalledWith({
        aiIndexId: AI_INDEX_ID,
        type: type.key,
        size: MAX_KI_PAGE_SIZE,
        query: 'foo',
      });

      submitSearch('');

      expect(mockUseListKi).toHaveBeenLastCalledWith({
        aiIndexId: AI_INDEX_ID,
        type: type.key,
        size: MAX_KI_PAGE_SIZE,
      });
    } finally {
      jest.useRealTimers();
    }
  });

  it('passes a trimmed query immediately when Enter is pressed', () => {
    jest.useFakeTimers();
    try {
      renderTypeDetails();
      mockUseListKi.mockClear();

      const searchBox = screen.getByTestId('contextListKiSearchBox');
      fireEvent.change(searchBox, { target: { value: '  foo  ' } });
      fireEvent.keyDown(searchBox, { key: 'Enter', code: 'Enter' });

      expect(mockUseListKi).toHaveBeenLastCalledWith({
        aiIndexId: AI_INDEX_ID,
        type: type.key,
        size: MAX_KI_PAGE_SIZE,
        query: 'foo',
      });
    } finally {
      jest.useRealTimers();
    }
  });

  it('shows the search empty message when a query returns no documents', () => {
    jest.useFakeTimers();
    try {
      mockUseListKi.mockReturnValue(listKiResult({ kis: [], total: 0 }));
      renderTypeDetails();
      submitSearch('refund');

      expect(screen.getByText('No Knowledge documents match your search.')).toBeInTheDocument();
      expect(
        screen.queryByText('No Knowledge documents of this type yet.')
      ).not.toBeInTheDocument();
    } finally {
      jest.useRealTimers();
    }
  });

  it('shows the matches cap note when searching with more results than the page size', () => {
    jest.useFakeTimers();
    try {
      mockUseListKi.mockReturnValue(
        listKiResult({
          total: MAX_KI_PAGE_SIZE + 1,
          summary: { total: MAX_KI_PAGE_SIZE + 1, countsByType: [] },
        })
      );
      renderTypeDetails();
      submitSearch('refund');

      expect(screen.getByText(/first 100 of 101 matches/)).toBeInTheDocument();
      expect(screen.queryByText(/most recent of/)).not.toBeInTheDocument();
    } finally {
      jest.useRealTimers();
    }
  });

  it('keeps the list visible while a search refetch is in flight', () => {
    mockUseListKi.mockReturnValue(listKiResult({ isFetching: true, isPreviousData: true }));

    renderTypeDetails();

    expect(
      screen.queryByTestId('contextDiscoveryGraphDetailsTypeListSkeleton')
    ).not.toBeInTheDocument();
    expect(screen.getAllByTestId('contextDiscoveryGraphDetailsKiRow').length).toBeGreaterThan(0);
  });
});
