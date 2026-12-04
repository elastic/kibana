/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { render, screen } from '@testing-library/react';
import { ReactFlowProvider, type NodeProps } from '@xyflow/react';
import type { RoutingNodeData, RoutingNode as RoutingNodeType } from '../types';
import { RoutingNode } from './routing_node';

const ROUTING_NODE_DATA: RoutingNodeData = {
  pipelineId: 'main',
  rules: [
    { handleId: 'rule-0', label: 'Condition: a', isCatchAll: false },
    { handleId: 'rule-1', label: 'Otherwise', isCatchAll: true },
  ],
};

const renderNode = (data: RoutingNodeData) =>
  render(
    <ReactFlowProvider>
      <RoutingNode {...({ data, selected: false, dragging: false } as NodeProps<RoutingNodeType>)} />
    </ReactFlowProvider>
  );

describe('RoutingNode', () => {
  it('lets every rule start a line, so a rule can send to several targets', () => {
    const { container } = renderNode(ROUTING_NODE_DATA);

    expect(screen.getAllByTestId('streamsCanvasRoutingNodeRule')).toHaveLength(2);
    const ruleHandles = container.querySelectorAll('.react-flow__handle.source');
    expect(ruleHandles).toHaveLength(2);
    ruleHandles.forEach((handle) => {
      expect(handle.classList.contains('connectablestart')).toBe(true);
    });
  });
});
