/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { EuiProvider } from '@elastic/eui';
import { fireEvent, render, screen } from '@testing-library/react';
import React from 'react';
import { DiscoveryGraphSvg } from './discovery_graph_svg';
import type { DiscoveryNode } from './discovery_types';

const baseNode = {
  cx: 100,
  cy: 200,
  r: 50,
  label: 'Facts',
  children: [],
};

const groupNode: DiscoveryNode = {
  ...baseNode,
  id: 'group:fact',
  kind: 'group',
  group: 'fact',
  count: 12,
};

const longLabelType: DiscoveryNode = {
  id: 'type:fact.query',
  kind: 'type',
  group: 'fact',
  type: 'fact.query',
  count: 3,
  cx: 120,
  cy: 180,
  r: 40,
  label: 'abcdefghijklmnop',
  children: [],
};

const renderSvg = (
  props: Omit<React.ComponentProps<typeof DiscoveryGraphSvg>, 'onNodeClick'> & {
    onNodeClick?: React.ComponentProps<typeof DiscoveryGraphSvg>['onNodeClick'];
  }
) => {
  const onNodeClick = props.onNodeClick ?? jest.fn();
  render(
    <EuiProvider>
      <DiscoveryGraphSvg {...props} onNodeClick={onNodeClick} />
    </EuiProvider>
  );
  return onNodeClick;
};

describe('DiscoveryGraphSvg', () => {
  it('calls onNodeClick for a visible group', () => {
    const onNodeClick = renderSvg({
      renderedNodes: [{ node: groupNode, visibility: 'visible' }],
    });
    fireEvent.click(screen.getByTestId('contextDiscoveryNode-group'));
    expect(onNodeClick).toHaveBeenCalledWith(groupNode, 'visible');
  });

  it('shows the loading ring for the loading node id', () => {
    renderSvg({
      renderedNodes: [{ node: groupNode, visibility: 'visible' }],
      loadingNodeId: groupNode.id,
    });
    expect(screen.getByTestId('contextDiscoveryBubbleLoading')).toBeInTheDocument();
  });

  it('truncates long type labels', () => {
    renderSvg({
      renderedNodes: [{ node: longLabelType, visibility: 'visible' }],
    });
    expect(screen.getByText(/…$/)).toBeInTheDocument();
    expect(screen.queryByText(longLabelType.label)).toBeNull();
  });
});