/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { EuiProvider } from '@elastic/eui';
import { render, screen } from '@testing-library/react';
import { ReactFlowProvider, type NodeProps } from '@xyflow/react';
import React from 'react';
import { LABEL_FONT_RATIO } from '../../constants';
import { DotNode } from './dot_node';
import type { DiscoveryFlowNode, DiscoveryNodeData } from './to_flow_node';

const mockUseShowLabel = jest.fn<boolean, [number]>();

jest.mock('./use_show_label', () => ({
  useShowLabel: (fontSize: number) => mockUseShowLabel(fontSize),
}));

const baseNodeProps: Omit<NodeProps<DiscoveryFlowNode>, 'data' | 'selected' | 'type' | 'id'> = {
  dragging: false,
  zIndex: 3,
  selectable: false,
  deletable: false,
  draggable: false,
  isConnectable: false,
  positionAbsoluteX: 0,
  positionAbsoluteY: 0,
};

const createDotNodeProps = (data: DiscoveryNodeData): NodeProps<DiscoveryFlowNode> => ({
  ...baseNodeProps,
  id: 'ki-node',
  type: 'dot',
  selected: false,
  data,
});

const renderDotNode = (data: DiscoveryNodeData) =>
  render(
    <EuiProvider>
      <ReactFlowProvider>
        <DotNode {...createDotNodeProps(data)} />
      </ReactFlowProvider>
    </EuiProvider>
  );

const KI_DATA: DiscoveryNodeData = {
  level: 'ki',
  label: 'backing-1:ki-42',
  r: 25,
  isContainer: false,
};

describe('DotNode', () => {
  beforeEach(() => {
    mockUseShowLabel.mockReset();
  });

  it('exposes role img with an aria-label matching the node label', () => {
    mockUseShowLabel.mockReturnValue(false);

    renderDotNode(KI_DATA);

    expect(screen.getByRole('img', { name: KI_DATA.label })).toBeInTheDocument();
  });

  it('sets title when the label is not shown', () => {
    mockUseShowLabel.mockReturnValue(false);

    renderDotNode(KI_DATA);

    expect(screen.getByRole('img', { name: KI_DATA.label })).toHaveAttribute(
      'title',
      KI_DATA.label
    );
    expect(screen.queryByText(KI_DATA.label)).not.toBeInTheDocument();
  });

  it('shows the visible label only when useShowLabel returns true', () => {
    mockUseShowLabel.mockReturnValue(true);

    renderDotNode(KI_DATA);

    const img = screen.getByRole('img', { name: KI_DATA.label });
    expect(img).not.toHaveAttribute('title');
    expect(screen.getByText(KI_DATA.label)).toBeInTheDocument();
    expect(mockUseShowLabel).toHaveBeenCalledWith(KI_DATA.r * LABEL_FONT_RATIO);
  });
});
