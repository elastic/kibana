/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { render, screen } from '@testing-library/react';
import { Position, ReactFlow, ReactFlowProvider, type Edge, type Node } from '@xyflow/react';
import { UnsavedMarksProvider, useUnsavedAriaLabels } from './canvas_unsaved_marks';

const handles = [
  { type: 'source' as const, position: Position.Right, x: 100, y: 20, width: 1, height: 1 },
  { type: 'target' as const, position: Position.Left, x: 0, y: 20, width: 1, height: 1 },
];

const flowNode = (id: string, x: number, title?: string): Node => ({
  id,
  position: { x, y: 0 },
  width: 100,
  height: 40,
  handles,
  ariaLabel: `Source: ${id}`,
  data: title ? { title } : {},
});

const Flow = ({ nodes, edges }: { nodes: Node[]; edges: Edge[] }) => {
  const labeled = useUnsavedAriaLabels(nodes, edges);
  return (
    <div style={{ width: 800, height: 400 }}>
      <ReactFlow nodes={labeled.nodes} edges={labeled.edges} />
    </div>
  );
};

describe('accessible names of unsaved nodes and lines', () => {
  const nodes = [
    flowNode('a', 0, 'Intake'),
    flowNode('b', 300, 'Main routing'),
    flowNode('c', 600),
  ];
  const edges: Edge[] = [
    { id: 'a->b', source: 'a', target: 'b' },
    { id: 'b->c', source: 'b', target: 'c' },
  ];

  it('puts Unsaved into the name React Flow gives a marked node and line', () => {
    render(
      <ReactFlowProvider>
        <UnsavedMarksProvider value={{ nodeIds: new Set(['b']), edgeIds: new Set(['b->c']) }}>
          <Flow nodes={nodes} edges={edges} />
        </UnsavedMarksProvider>
      </ReactFlowProvider>
    );
    expect(screen.getByRole('group', { name: 'Unsaved. Source: b' })).toBeInTheDocument();
    expect(screen.getByRole('group', { name: 'Source: a' })).toBeInTheDocument();
    expect(
      screen.getByRole('group', { name: 'Unsaved line from Main routing to c' })
    ).toBeInTheDocument();
    expect(screen.getByRole('group', { name: 'Edge from a to b' })).toBeInTheDocument();
  });
});
