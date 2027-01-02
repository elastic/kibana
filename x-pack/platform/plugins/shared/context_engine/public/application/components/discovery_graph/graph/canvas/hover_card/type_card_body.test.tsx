/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { screen } from '@testing-library/react';
import React from 'react';
import type { KiListItem } from '../../../../../../../common/http_api/knowledge_indicators';
import type { useListKi } from '../../../../../hooks/use_list_ki';
import { toLayout } from '../../layout/pack_layout';
import { TypeCardBody } from './type_card_body';
import { AI_INDEX_ID, makeGroupNode, makeTypeNode, renderWithProviders } from './test_utils';

const mockUseListKi = jest.fn<ReturnType<typeof useListKi>, [Parameters<typeof useListKi>[0]]>();

jest.mock('../../../../../hooks/use_list_ki', () => ({
  useListKi: (args: Parameters<typeof useListKi>[0]) => mockUseListKi(args),
}));

const group = makeGroupNode({ label: 'skills', count: 2814 });
const type = makeTypeNode({ count: 2814, label: 'topic' });
const layoutWithGroup = toLayout([group, type]);
const layoutWithoutParentGroup = toLayout([makeTypeNode({ parentId: undefined, count: 10 })]);

const mockKis = (items: Array<Pick<KiListItem, 'id' | 'index' | 'title'>>): KiListItem[] =>
  items.map(({ id, index, title }) => ({
    id,
    index,
    title,
    status: 'active',
  }));

const listKiResult = (
  overrides: Partial<Omit<ReturnType<typeof useListKi>, 'refetch'>> & {
    refetch?: jest.Mock;
  } = {}
): ReturnType<typeof useListKi> => ({
  kis: mockKis([
    { id: 'ki-a', index: 'idx', title: 'First sample' },
    { id: 'ki-b', index: 'idx', title: 'Second sample' },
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

const renderTypeCard = (
  node: ReturnType<typeof makeTypeNode>,
  layout = layoutWithGroup
): ReturnType<typeof renderWithProviders> =>
  renderWithProviders(<TypeCardBody node={node} layout={layout} aiIndexId={AI_INDEX_ID} />);

describe('TypeCardBody', () => {
  beforeEach(() => {
    mockUseListKi.mockReturnValue(listKiResult());
  });

  it('requests a sample list for the type key', () => {
    renderTypeCard(type);

    expect(mockUseListKi).toHaveBeenCalledWith({
      aiIndexId: AI_INDEX_ID,
      type: type.key,
      size: 4,
      retry: 0,
    });
  });

  it('shows a skeleton while loading and hides list rows', () => {
    mockUseListKi.mockReturnValue(listKiResult({ isLoading: true }));

    renderTypeCard(type);

    expect(
      screen.getByTestId('contextDiscoveryGraphHoverCardTypeListSkeleton')
    ).toBeInTheDocument();
    expect(screen.queryByText('First sample')).not.toBeInTheDocument();
  });

  it('renders sample titles and a more-documents line', () => {
    renderTypeCard(type);

    expect(screen.getByText('First sample')).toBeInTheDocument();
    expect(screen.getByText('Second sample')).toBeInTheDocument();
    expect(screen.getByText('+2,812 more')).toBeInTheDocument();
  });

  it('falls back to ki id when title is missing', () => {
    mockUseListKi.mockReturnValue(
      listKiResult({
        kis: mockKis([{ id: 'ki-only-id', index: 'idx' }]),
        total: 1,
      })
    );

    renderTypeCard(makeTypeNode({ count: 1 }));

    expect(screen.getByText('ki-only-id')).toBeInTheDocument();
  });

  it('omits the group from the subtitle when the parent is missing from the layout', () => {
    renderTypeCard(makeTypeNode({ parentId: undefined, count: 10 }), layoutWithoutParentGroup);

    expect(screen.getByText('10 documents')).toBeInTheDocument();
    expect(screen.queryByText(/skills/)).not.toBeInTheDocument();
  });

  it('includes the parent group label in the subtitle when present', () => {
    renderTypeCard(type);

    expect(screen.getByText(/skills/)).toBeInTheDocument();
  });

  it('shows an error message and hides the list when the request errors', () => {
    mockUseListKi.mockReturnValue(listKiResult({ error: new Error('network'), kis: [], total: 0 }));

    renderTypeCard(type);

    expect(screen.getByTestId('contextDiscoveryGraphHoverCardError')).toHaveTextContent(
      'Unable to load Knowledge documents'
    );
    expect(screen.queryByText('First sample')).not.toBeInTheDocument();
    expect(
      screen.queryByTestId('contextDiscoveryGraphHoverCardTypeListSkeleton')
    ).not.toBeInTheDocument();
  });
});
