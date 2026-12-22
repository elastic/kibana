/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { screen } from '@testing-library/react';
import React from 'react';
import { MAX_KI_PAGE_SIZE } from '../../../../../common/constants';
import type { KiListItem } from '../../../../../common/http_api/knowledge_indicators';
import type { useListKi } from '../../../hooks/use_list_ki';
import { toLayout } from '../graph/layout/pack_layout';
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

const renderTypeDetails = (): ReturnType<typeof renderWithProviders> =>
  renderWithProviders(<TypeDetails aiIndexId={AI_INDEX_ID} node={type} layout={layoutWithGroup} />);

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
});
