/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { screen } from '@testing-library/react';
import React from 'react';
import { FACT_TYPE_PREFIX } from '../../../../../../../common/dreaming';
import type { KiListItem } from '../../../../../../../common/http_api/knowledge_indicators';
import { getNodeId } from '../../../helpers';
import type { DiscoveryNode } from '../../../types';
import { TYPE_CARD_SAMPLE_SIZE } from './hover_card_constants';
import { TypeCardBody, getTypeCardSkeletonLineCount } from './type_card_body';
import { AI_INDEX_ID, buildLayout, renderHoverCard } from './test_utils';

interface MockUseListKiArgs {
  aiIndexId: string | undefined;
  type?: string;
  size?: number;
  retry?: number;
}

interface MockUseListKiResult {
  kis: KiListItem[];
  total: number;
  summary: { total: number; countsByType: [] };
  isLoading: boolean;
  isFetching: boolean;
  isPreviousData: boolean;
  error: Error | undefined;
  refetch: jest.Mock;
}

const mockUseListKi = jest.fn<MockUseListKiResult, [MockUseListKiArgs]>();

jest.mock('../../../../../hooks/use_list_ki', () => ({
  useListKi: (args: MockUseListKiArgs) => mockUseListKi(args),
}));

const groupNodeId = getNodeId('group', 'fact');
const typeNodeId = getNodeId('type', `${FACT_TYPE_PREFIX}topic`);
const typeKey = `${FACT_TYPE_PREFIX}topic`;

const typeNode = (overrides: Partial<DiscoveryNode> = {}): DiscoveryNode => ({
  id: typeNodeId,
  level: 'type',
  groupId: 'fact',
  key: typeKey,
  parentId: groupNodeId,
  label: 'topic',
  count: 2814,
  cx: 0,
  cy: 0,
  r: 20,
  ...overrides,
});

const groupNode: DiscoveryNode = {
  id: groupNodeId,
  level: 'group',
  groupId: 'fact',
  key: 'fact',
  label: 'skills',
  count: 2814,
  cx: 0,
  cy: 0,
  r: 40,
};

const layout = buildLayout([groupNode, typeNode()]);

const layoutWithoutParentGroup = buildLayout([typeNode({ parentId: undefined })]);

const mockKis = (items: Array<Pick<KiListItem, 'id' | 'index' | 'title'>>): KiListItem[] =>
  items.map(({ id, index, title }) => ({
    id,
    index,
    title,
    status: 'active',
  }));

const listKiResult = (
  overrides: Partial<Omit<MockUseListKiResult, 'refetch'>> & {
    refetch?: jest.Mock;
  } = {}
): MockUseListKiResult => ({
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

describe('getTypeCardSkeletonLineCount', () => {
  it('falls back to the sample size when count is missing or zero', () => {
    expect(getTypeCardSkeletonLineCount(undefined)).toBe(TYPE_CARD_SAMPLE_SIZE);
    expect(getTypeCardSkeletonLineCount(0)).toBe(TYPE_CARD_SAMPLE_SIZE);
  });

  it('matches list rows plus an optional more line', () => {
    expect(getTypeCardSkeletonLineCount(1)).toBe(1);
    expect(getTypeCardSkeletonLineCount(TYPE_CARD_SAMPLE_SIZE)).toBe(TYPE_CARD_SAMPLE_SIZE);
    expect(getTypeCardSkeletonLineCount(TYPE_CARD_SAMPLE_SIZE + 1)).toBe(TYPE_CARD_SAMPLE_SIZE + 1);
  });
});

describe('TypeCardBody', () => {
  beforeEach(() => {
    mockUseListKi.mockReturnValue(listKiResult());
  });

  it('requests a sample list for the type key', () => {
    renderHoverCard({
      layout,
      children: <TypeCardBody node={typeNode()} />,
    });

    expect(mockUseListKi).toHaveBeenCalledWith({
      aiIndexId: AI_INDEX_ID,
      type: typeKey,
      size: TYPE_CARD_SAMPLE_SIZE,
      retry: 0,
    });
  });

  it('shows a skeleton while loading', () => {
    mockUseListKi.mockReturnValue(listKiResult({ isLoading: true }));

    renderHoverCard({
      layout,
      children: <TypeCardBody node={typeNode()} />,
    });

    expect(screen.getByText(/2,814 documents/)).toBeInTheDocument();
    expect(screen.getByText('skills')).toBeInTheDocument();
    expect(
      screen.getByTestId('contextDiscoveryGraphHoverCardTypeListSkeleton')
    ).toBeInTheDocument();
    expect(screen.queryByText('First sample')).not.toBeInTheDocument();
  });

  it('uses a skeleton line count that matches the loaded list', () => {
    mockUseListKi.mockReturnValue(listKiResult({ isLoading: true }));

    renderHoverCard({
      layout,
      children: <TypeCardBody node={typeNode()} />,
    });

    const expectedLines = getTypeCardSkeletonLineCount(typeNode().count);
    const skeleton = screen.getByTestId('contextDiscoveryGraphHoverCardTypeListSkeleton');
    expect(skeleton.childElementCount).toBe(expectedLines);
  });

  it('renders sample titles and a more-documents line', () => {
    renderHoverCard({
      layout,
      children: <TypeCardBody node={typeNode()} />,
    });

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

    renderHoverCard({
      layout,
      children: <TypeCardBody node={typeNode({ count: 1 })} />,
    });

    expect(screen.getByText('ki-only-id')).toBeInTheDocument();
  });

  it('omits the group from the subtitle when the parent is missing from the layout', () => {
    renderHoverCard({
      layout: layoutWithoutParentGroup,
      children: <TypeCardBody node={typeNode({ parentId: undefined, count: 10 })} />,
    });

    expect(screen.getByText('10 documents')).toBeInTheDocument();
    expect(screen.queryByText(/skills/)).not.toBeInTheDocument();
  });

  it('shows an error message and hides the list when the request errors', () => {
    mockUseListKi.mockReturnValue(listKiResult({ error: new Error('network') }));

    renderHoverCard({
      layout,
      children: <TypeCardBody node={typeNode()} />,
    });

    expect(screen.getByText(/2,814 documents/)).toBeInTheDocument();
    expect(screen.getByText('skills')).toBeInTheDocument();
    expect(screen.getByTestId('contextDiscoveryGraphHoverCardError')).toHaveTextContent(
      'Unable to load Knowledge documents'
    );
    expect(screen.queryByText('First sample')).not.toBeInTheDocument();
    expect(
      screen.queryByTestId('contextDiscoveryGraphHoverCardTypeListSkeleton')
    ).not.toBeInTheDocument();
    expect(mockUseListKi).toHaveBeenCalledWith(
      expect.objectContaining({
        retry: 0,
      })
    );
  });

  it('capitalizes the type title and group label in the subtitle via CSS', () => {
    renderHoverCard({
      layout,
      children: <TypeCardBody node={typeNode({ label: 'topic' })} />,
    });

    expect(screen.getByText('topic')).toHaveStyle({ textTransform: 'capitalize' });
    expect(screen.getByText('skills')).toHaveStyle({ textTransform: 'capitalize' });
  });
});
