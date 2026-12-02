/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { EuiProvider } from '@elastic/eui';
import { fireEvent, render, screen } from '@testing-library/react';
import { ReactFlowProvider } from '@xyflow/react';
import React from 'react';
import type { KiListItem } from '../../../../common/http_api/knowledge_indicators';
import { DiscoveryKiLeafNode } from './discovery_ki_leaf_node';
import type { DiscoveryNode } from './discovery_types';

const kiNode: Extract<DiscoveryNode, { kind: 'ki' }> = {
  id: 'ki:idx:abcdefghijklmnop',
  kind: 'ki',
  cx: 120,
  cy: 220,
  r: 20,
  label: 'abcdefghijklmnop',
  children: [],
  ki: { id: 'abcdefghijklmnop', index: 'idx', status: 'active' } satisfies KiListItem,
};

const renderLeaf = (onKiClick: (kiId: string) => void) =>
  render(
    <EuiProvider>
      <ReactFlowProvider>
        <DiscoveryKiLeafNode
          id={kiNode.id}
          type="discoveryKiLeaf"
          data={{ node: kiNode, visibility: 'visible', onKiClick }}
          selected={false}
          selectable={false}
          deletable={false}
          draggable={false}
          dragging={false}
          zIndex={0}
          isConnectable={false}
          positionAbsoluteX={0}
          positionAbsoluteY={0}
        />
      </ReactFlowProvider>
    </EuiProvider>
  );

describe('DiscoveryKiLeafNode', () => {
  it('renders a circle and a truncated label below it', () => {
    renderLeaf(jest.fn());

    expect(screen.getByTestId('contextDiscoveryNode-ki')).toBeInTheDocument();
    expect(screen.getByText(/…$/)).toBeInTheDocument();
    expect(screen.queryByText(kiNode.label)).toBeNull();
  });

  it('calls onKiClick when the circle is clicked', () => {
    const onKiClick = jest.fn();
    renderLeaf(onKiClick);

    fireEvent.click(screen.getByLabelText(kiNode.label));
    expect(onKiClick).toHaveBeenCalledWith(kiNode.id);
  });
});
