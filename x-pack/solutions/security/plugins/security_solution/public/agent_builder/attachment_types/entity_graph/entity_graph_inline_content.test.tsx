/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { render, screen } from '@testing-library/react';
import type { HttpStart } from '@kbn/core-http-browser';
import type { AttachmentRenderProps } from '@kbn/agent-builder-browser/attachments';
import { useEntityGraphData } from '@kbn/cloud-security-posture-graph/src/hooks';
import {
  ENTITY_GRAPH_ATTACHMENT_TEST_ID,
  EntityGraphInlineContent,
} from './entity_graph_inline_content';
import type { EntityGraphAttachment, EntityGraphAttachmentData } from './types';

jest.mock('@kbn/cloud-security-posture-graph/src/hooks', () => ({
  useEntityGraphData: jest.fn(),
}));

jest.mock('../../../flyout_v2/shared/components/graph_preview', () => ({
  GraphPreview: ({
    isLoading,
    isError,
    data,
  }: {
    isLoading: boolean;
    isError: boolean;
    data?: { nodes: unknown[] };
  }) => (
    <div data-test-subj="mockGraphPreview">
      {isLoading ? 'loading' : isError ? 'error' : `nodes:${data?.nodes?.length ?? 0}`}
    </div>
  ),
}));

const mockUseEntityGraphData = useEntityGraphData as jest.Mock;

const hostData: EntityGraphAttachmentData = {
  identifierType: 'host',
  identifier: 'server1',
  entityStoreId: 'host:server1',
  timeRange: { from: 'now-30d', to: 'now' },
};

const renderInline = (data: EntityGraphAttachmentData = hostData) => {
  const props = {
    attachment: {
      id: 'a',
      type: 'security.entity_graph',
      data,
    } as unknown as EntityGraphAttachment,
    isSidebar: false,
  } as AttachmentRenderProps<EntityGraphAttachment>;

  return render(<EntityGraphInlineContent {...props} http={{} as HttpStart} />);
};

describe('EntityGraphInlineContent', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    mockUseEntityGraphData.mockReturnValue({ isLoading: false, isError: false, data: undefined });
  });

  it('seeds useEntityGraphData with the entity id and time window from the payload', () => {
    renderInline();
    expect(mockUseEntityGraphData).toHaveBeenCalledWith({
      entityId: 'host:server1',
      start: 'now-30d',
      end: 'now',
    });
  });

  it("passes the entity's identity fields from the payload so its events are fetched", () => {
    const sourceFields = { 'user.name': 'alice', 'host.id': 'h1' };
    renderInline({ ...hostData, sourceFields });
    expect(mockUseEntityGraphData).toHaveBeenCalledWith(
      expect.objectContaining({ entityRecord: sourceFields })
    );
  });

  it('renders the entity alone for an attachment saved without sourceFields', () => {
    renderInline(hostData);

    const [request] = mockUseEntityGraphData.mock.calls[0];
    expect(request.entityId).toBe('host:server1');
    expect(request.entityRecord).toBeUndefined();
    expect(screen.getByTestId('mockGraphPreview')).toHaveTextContent('nodes:0');
    expect(screen.getByTestId('mockGraphPreview')).not.toHaveTextContent('error');
  });

  it.each([
    ['loading', { isLoading: true, isError: false, data: undefined }, 'loading'],
    ['error', { isLoading: false, isError: true, data: undefined }, 'error'],
    ['empty', { isLoading: false, isError: false, data: { nodes: [], edges: [] } }, 'nodes:0'],
    [
      'data',
      { isLoading: false, isError: false, data: { nodes: [{ id: 'a' }], edges: [] } },
      'nodes:1',
    ],
  ])('renders the %s state', (_name, hookResult, expected) => {
    mockUseEntityGraphData.mockReturnValue(hookResult);
    renderInline();
    expect(screen.getByTestId(ENTITY_GRAPH_ATTACHMENT_TEST_ID)).toBeInTheDocument();
    expect(screen.getByTestId('mockGraphPreview')).toHaveTextContent(expected);
  });
});
