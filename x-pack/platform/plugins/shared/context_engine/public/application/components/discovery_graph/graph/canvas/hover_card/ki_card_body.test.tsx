/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { screen } from '@testing-library/react';
import React from 'react';
import { FACT_TYPE_PREFIX } from '../../../../../../../common/dreaming';
import type { GetKiResponse } from '../../../../../../../common/http_api/knowledge_indicators';
import { getNodeId } from '../../../helpers';
import type { DiscoveryNode } from '../../../types';
import { KiCardBody } from './ki_card_body';
import { AI_INDEX_ID, buildLayout, renderHoverCard } from './test_utils';

interface MockUseKiArgs {
  aiIndexId: string;
  kiId: string;
  index: string;
  enabled?: boolean;
  retry?: number;
}

interface MockUseKiResult {
  ki: GetKiResponse | undefined;
  isLoading: boolean;
  error: Error | undefined;
}

const mockUseKi = jest.fn<MockUseKiResult, [MockUseKiArgs]>();

jest.mock('../../../../../hooks/use_ki', () => ({
  useKi: (args: MockUseKiArgs) => mockUseKi(args),
}));

const typeNodeId = getNodeId('type', `${FACT_TYPE_PREFIX}topic`);
const kiKey = 'idx-a:ki-1';
const kiNodeId = getNodeId('ki', kiKey);

const typeLayoutNode: DiscoveryNode = {
  id: typeNodeId,
  level: 'type',
  groupId: 'fact',
  key: `${FACT_TYPE_PREFIX}topic`,
  label: 'topic',
  count: 1,
  cx: 0,
  cy: 0,
  r: 20,
};

const kiNode = (overrides: Partial<DiscoveryNode> = {}): DiscoveryNode => ({
  id: kiNodeId,
  level: 'ki',
  groupId: 'fact',
  key: kiKey,
  parentId: typeNodeId,
  label: 'Dependency map: notify-proxy',
  cx: 0,
  cy: 0,
  r: 8,
  dotR: 2,
  ki: { id: 'ki-1', index: 'idx-a' },
  ...overrides,
});

const layout = buildLayout([typeLayoutNode]);

const layoutWithoutParentType = buildLayout([]);

const kiResponse = (connectionUris: Array<string | undefined>): GetKiResponse => ({
  id: 'ki-1',
  document: {
    references: connectionUris.map((uri) =>
      uri === undefined ? { relation: 'relates_to' } : { uri, relation: 'relates_to' }
    ),
  },
  resolved_references: [],
});

const useKiResult = (overrides: Partial<MockUseKiResult> = {}): MockUseKiResult => ({
  ki: kiResponse(['ki://one']),
  isLoading: false,
  error: undefined,
  ...overrides,
});

describe('KiCardBody', () => {
  beforeEach(() => {
    mockUseKi.mockReturnValue(useKiResult());
  });

  it('does not call useKi when ki coordinates are missing but still renders the header', () => {
    renderHoverCard({
      layout,
      children: <KiCardBody node={kiNode({ ki: undefined })} />,
    });

    expect(mockUseKi).not.toHaveBeenCalled();
    expect(screen.getByText('Dependency map: notify-proxy')).toBeInTheDocument();
    expect(screen.getByText('topic')).toHaveStyle({ textTransform: 'capitalize' });
  });

  it('calls useKi with the ai index, ki id, index, and retry zero', () => {
    renderHoverCard({
      layout,
      children: <KiCardBody node={kiNode()} />,
    });

    expect(mockUseKi).toHaveBeenCalledWith({
      aiIndexId: AI_INDEX_ID,
      kiId: 'ki-1',
      index: 'idx-a',
      retry: 0,
    });
  });

  it('shows the type label and a connections skeleton while loading', () => {
    mockUseKi.mockReturnValue(useKiResult({ isLoading: true, ki: undefined }));

    renderHoverCard({
      layout,
      children: <KiCardBody node={kiNode()} />,
    });

    expect(screen.getByText('topic')).toHaveStyle({ textTransform: 'capitalize' });
    expect(screen.getByText('·')).toBeInTheDocument();
    expect(
      screen.getByTestId('contextDiscoveryGraphHoverCardConnectionsSkeleton')
    ).toBeInTheDocument();
    expect(screen.queryByText(/connection/)).not.toBeInTheDocument();
  });

  it('shows only the connections skeleton while loading when the parent type is missing', () => {
    mockUseKi.mockReturnValue(useKiResult({ isLoading: true, ki: undefined }));

    renderHoverCard({
      layout: layoutWithoutParentType,
      children: <KiCardBody node={kiNode()} />,
    });

    expect(screen.queryByText('topic')).not.toBeInTheDocument();
    expect(
      screen.getByTestId('contextDiscoveryGraphHoverCardConnectionsSkeleton')
    ).toBeInTheDocument();
  });

  it('does not show the connections skeleton when loaded', () => {
    renderHoverCard({
      layout,
      children: <KiCardBody node={kiNode()} />,
    });

    expect(screen.getByText('topic')).toBeInTheDocument();
    expect(screen.getByText(/· 1 connection$/)).toBeInTheDocument();
    expect(
      screen.queryByTestId('contextDiscoveryGraphHoverCardConnectionsSkeleton')
    ).not.toBeInTheDocument();
  });

  it('shows the type label and an error message when the request errors', () => {
    mockUseKi.mockReturnValue(useKiResult({ error: new Error('fail'), ki: undefined }));

    renderHoverCard({
      layout,
      children: <KiCardBody node={kiNode()} />,
    });

    expect(screen.getByText('topic')).toHaveStyle({ textTransform: 'capitalize' });
    expect(screen.getByTestId('contextDiscoveryGraphHoverCardError')).toHaveTextContent(
      'Unable to load connections'
    );
    expect(
      screen.queryByTestId('contextDiscoveryGraphHoverCardConnectionsSkeleton')
    ).not.toBeInTheDocument();
    expect(screen.queryByText(/· \d+ connection/)).not.toBeInTheDocument();
  });

  it.each([
    { uris: ['ki://a'], connectionText: /· 1 connection$/ },
    { uris: ['ki://a', 'ki://b', ''], connectionText: /· 2 connections$/ },
    { uris: [], connectionText: /· 0 connections$/ },
  ])('appends connection counts when loaded ($connectionText)', ({ uris, connectionText }) => {
    mockUseKi.mockReturnValue(useKiResult({ ki: kiResponse(uris) }));

    renderHoverCard({
      layout,
      children: <KiCardBody node={kiNode()} />,
    });

    expect(screen.getByText('topic')).toBeInTheDocument();
    expect(screen.getByText(connectionText)).toBeInTheDocument();
  });

  it('ignores references that lack a uri', () => {
    mockUseKi.mockReturnValue(
      useKiResult({
        ki: {
          id: 'ki-1',
          document: {
            references: [{ uri: '' }, { uri: 'ki://valid' }],
          },
          resolved_references: [],
        },
      })
    );

    renderHoverCard({
      layout,
      children: <KiCardBody node={kiNode()} />,
    });

    expect(screen.getByText('topic')).toBeInTheDocument();
    expect(screen.getByText(/· 1 connection$/)).toBeInTheDocument();
  });

  it('does not capitalize the KI title', () => {
    renderHoverCard({
      layout,
      children: <KiCardBody node={kiNode({ label: 'Dependency map: notify-proxy' })} />,
    });

    expect(screen.getByText('Dependency map: notify-proxy')).not.toHaveStyle({
      textTransform: 'capitalize',
    });
    expect(screen.getByText('topic')).toHaveStyle({ textTransform: 'capitalize' });
  });
});
