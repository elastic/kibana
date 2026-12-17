/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { screen } from '@testing-library/react';
import React from 'react';
import type {
  GetKiResponse,
  KiReferenceView,
} from '../../../../../../../common/http_api/knowledge_indicators';
import type { useKi } from '../../../../../hooks/use_ki';
import { toLayout } from '../../layout/pack_layout';
import { KiCardBody } from './ki_card_body';
import { AI_INDEX_ID, makeKiNode, makeTypeNode, renderWithProviders } from './test_utils';

const mockUseKi = jest.fn<ReturnType<typeof useKi>, [Parameters<typeof useKi>[0]]>();

jest.mock('../../../../../hooks/use_ki', () => ({
  useKi: (args: Parameters<typeof useKi>[0]) => mockUseKi(args),
}));

const typeNode = makeTypeNode({ label: 'topic' });
const layout = toLayout([typeNode]);
const layoutWithoutParentType = toLayout([]);

const kiReference = (id: string): KiReferenceView => ({
  kind: 'ki',
  id,
  uri: `ki://${id}`,
  relation: 'relates_to',
});

const kiResponse = (resolvedReferences: KiReferenceView[]): GetKiResponse => ({
  id: 'ki-1',
  document: { references: [] },
  resolved_references: resolvedReferences,
});

const useKiResult = (
  overrides: Partial<ReturnType<typeof useKi>> = {}
): ReturnType<typeof useKi> => ({
  ki: kiResponse([kiReference('one')]),
  isLoading: false,
  error: undefined,
  ...overrides,
});

const renderKiCard = (
  node: ReturnType<typeof makeKiNode>,
  cardLayout = layout
): ReturnType<typeof renderWithProviders> =>
  renderWithProviders(<KiCardBody node={node} layout={cardLayout} aiIndexId={AI_INDEX_ID} />);

describe('KiCardBody', () => {
  beforeEach(() => {
    mockUseKi.mockReturnValue(useKiResult());
  });

  it('disables the request and shows no skeleton when ki coordinates are missing', () => {
    // A disabled query keeps reporting loading.
    mockUseKi.mockReturnValue(useKiResult({ isLoading: true, ki: undefined }));

    renderKiCard(makeKiNode({ ki: undefined }));

    expect(mockUseKi).toHaveBeenCalledWith({
      aiIndexId: AI_INDEX_ID,
      kiId: '',
      index: '',
      enabled: false,
      retry: 0,
    });
    expect(screen.getByText('topic')).toBeInTheDocument();
    expect(
      screen.queryByTestId('contextDiscoveryGraphHoverCardConnectionsSkeleton')
    ).not.toBeInTheDocument();
  });

  it('calls useKi with the ai index, ki id, index, and retry zero', () => {
    renderKiCard(makeKiNode());

    expect(mockUseKi).toHaveBeenCalledWith({
      aiIndexId: AI_INDEX_ID,
      kiId: 'ki-42',
      index: 'backing-1',
      enabled: true,
      retry: 0,
    });
  });

  it('shows a connections skeleton while loading', () => {
    mockUseKi.mockReturnValue(useKiResult({ isLoading: true, ki: undefined }));

    renderKiCard(makeKiNode());

    expect(
      screen.getByTestId('contextDiscoveryGraphHoverCardConnectionsSkeleton')
    ).toBeInTheDocument();
    expect(screen.queryByText(/connection/)).not.toBeInTheDocument();
  });

  it('shows only the connections skeleton while loading when the parent type is missing', () => {
    mockUseKi.mockReturnValue(useKiResult({ isLoading: true, ki: undefined }));

    renderKiCard(makeKiNode(), layoutWithoutParentType);

    expect(screen.queryByText('topic')).not.toBeInTheDocument();
    expect(
      screen.getByTestId('contextDiscoveryGraphHoverCardConnectionsSkeleton')
    ).toBeInTheDocument();
  });

  it('shows connection counts from resolved_references length', () => {
    mockUseKi.mockReturnValue(
      useKiResult({
        ki: kiResponse([kiReference('a'), kiReference('b')]),
      })
    );

    renderKiCard(makeKiNode());

    expect(screen.getByText(/2 connections/)).toBeInTheDocument();
  });

  it('shows the type label without connections when the document is still missing after load', () => {
    mockUseKi.mockReturnValue(useKiResult({ ki: undefined }));

    renderKiCard(makeKiNode());

    expect(screen.getByText('topic')).toBeInTheDocument();
    expect(screen.queryByText(/connection/)).not.toBeInTheDocument();
  });

  it('shows an error message when the request errors', () => {
    mockUseKi.mockReturnValue(useKiResult({ error: new Error('fail'), ki: undefined }));

    renderKiCard(makeKiNode());

    expect(screen.getByTestId('contextDiscoveryGraphHoverCardError')).toHaveTextContent(
      'Unable to load connections'
    );
    expect(
      screen.queryByTestId('contextDiscoveryGraphHoverCardConnectionsSkeleton')
    ).not.toBeInTheDocument();
  });
});
