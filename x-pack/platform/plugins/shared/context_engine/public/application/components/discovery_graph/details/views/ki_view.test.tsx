/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { fireEvent, screen } from '@testing-library/react';
import React from 'react';
import type { GetKiResponse } from '../../../../../../common/http_api/knowledge_indicators';
import type { useKi } from '../../../../hooks/use_ki';
import { toLayout } from '../../graph/layout/pack_layout';
import {
  AI_INDEX_ID,
  makeKiNode,
  makeTypeNode,
  renderWithProviders,
} from '../../graph/canvas/hover_card/test_utils';
import type { GetKiConnectionLinkProps } from '../../../ki/view/connections/ki_connections_section';
import { getKiDetailsDescription, KiView } from './ki_view';

const mockUseKi = jest.fn<ReturnType<typeof useKi>, [Parameters<typeof useKi>[0]]>();

jest.mock('../../../ki/view/connections/ki_connections_section', () => ({
  KiConnectionsSection: ({
    getConnectionLinkProps,
  }: {
    getConnectionLinkProps: GetKiConnectionLinkProps;
  }) => (
    <button type="button" {...getConnectionLinkProps({ id: 'other-ki', type: 'entity.service' })}>
      open connection
    </button>
  ),
}));

jest.mock('../../../../hooks/use_ki', () => ({
  useKi: (args: Parameters<typeof useKi>[0]) => mockUseKi(args),
}));

const typeLayout = toLayout([
  makeTypeNode({
    id: 'type:entity.service',
    label: 'Service',
    groupId: 'entity',
    key: 'entity.service',
  }),
]);

const kiNode = makeKiNode({
  label: 'profile-api',
  groupId: 'entity',
  parentId: 'type:entity.service',
  ki: { id: 'ki-profile' },
});

const makeKiResponse = (document: GetKiResponse['document']): GetKiResponse => ({
  id: kiNode.ki.id,
  document,
  resolved_references: [],
});

describe('getKiDetailsDescription', () => {
  it('prefers description over content and truncates long content', () => {
    expect(
      getKiDetailsDescription({
        description: 'short',
        content: 'ignored',
      })
    ).toBe('short');
    expect(getKiDetailsDescription({ content: 'x'.repeat(221) })).toBe(`${'x'.repeat(219)}…`);
    expect(getKiDetailsDescription({})).toBeUndefined();
  });
});

describe('KiView', () => {
  afterEach(() => {
    jest.clearAllMocks();
  });

  const renderKiView = (layout = typeLayout) => {
    const onClose = jest.fn();
    const onNavigate = jest.fn();
    renderWithProviders(
      <KiView
        aiIndexId={AI_INDEX_ID}
        kiNode={kiNode}
        layout={layout}
        onNavigate={onNavigate}
        onClose={onClose}
      />
    );
    return { onClose, onNavigate };
  };

  it('fetches the KI with useKi', () => {
    mockUseKi.mockReturnValue({ ki: undefined, isLoading: true, error: undefined });
    renderKiView();

    expect(mockUseKi).toHaveBeenCalledWith({
      aiIndexId: AI_INDEX_ID,
      kiId: 'ki-profile',
    });
  });

  it('calls onClose when the close button is clicked', () => {
    mockUseKi.mockReturnValue({ ki: undefined, isLoading: true, error: undefined });
    const { onClose } = renderKiView();
    fireEvent.click(screen.getByTestId('contextDiscoveryGraphDetailsKiClose'));

    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('shows the group singular label and the type node label in the badge', () => {
    mockUseKi.mockReturnValue({
      ki: makeKiResponse({
        type: 'entity.host',
        title: 'queue-ap-south-551',
        updated_at: '2024-06-01T12:00:00.000Z',
      }),
      isLoading: false,
      error: undefined,
    });

    renderKiView();

    expect(screen.getByText('Entity · Service')).toBeInTheDocument();
  });

  it('falls back to the formatted document type when the type node is not in the layout', () => {
    const layoutWithoutType = toLayout([]);
    const kiWithoutParentInLayout = makeKiNode({
      label: 'profile-api',
      groupId: 'entity',
      parentId: 'type:entity.service',
      ki: { id: 'ki-profile' },
    });

    mockUseKi.mockReturnValue({
      ki: makeKiResponse({
        type: 'entity.host',
        title: 'queue-ap-south-551',
      }),
      isLoading: false,
      error: undefined,
    });

    renderWithProviders(
      <KiView
        aiIndexId={AI_INDEX_ID}
        kiNode={kiWithoutParentInLayout}
        layout={layoutWithoutType}
        onNavigate={jest.fn()}
        onClose={jest.fn()}
      />
    );

    expect(screen.getByText('Entity · entity host')).toBeInTheDocument();
  });

  it('omits the updated line when updated_at is missing', () => {
    mockUseKi.mockReturnValue({
      ki: makeKiResponse({
        type: 'entity.host',
        title: 'queue-ap-south-551',
      }),
      isLoading: false,
      error: undefined,
    });

    renderKiView();

    expect(screen.queryByText(/^Updated /)).not.toBeInTheDocument();
  });

  it('shows the error message when the fetch fails', () => {
    mockUseKi.mockReturnValue({
      ki: undefined,
      isLoading: false,
      error: new Error('KI fetch failed'),
    });

    renderKiView();

    expect(screen.getByTestId('contextDiscoveryGraphDetailsKiError')).toHaveTextContent(
      'KI fetch failed'
    );
  });

  it('navigates the graph to a clicked connection', () => {
    mockUseKi.mockReturnValue({ ki: undefined, isLoading: true, error: undefined });
    const { onNavigate } = renderKiView();

    fireEvent.click(screen.getByText('open connection'));

    expect(onNavigate).toHaveBeenCalledWith({
      focusId: 'type:entity.service',
      kiNodeId: 'ki:other-ki',
    });
  });
});
