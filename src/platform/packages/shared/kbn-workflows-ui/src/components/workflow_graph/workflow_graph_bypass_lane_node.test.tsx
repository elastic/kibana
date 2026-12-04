/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { render } from '@testing-library/react';
import { Handle, Position } from '@xyflow/react';
import type { Node, NodeProps } from '@xyflow/react';
import React from 'react';
import { WorkflowGraphBypassLaneNode } from './workflow_graph_bypass_lane_node';
import type { WorkflowBypassLaneData } from './workflow_node_data';

// Spy on Handle: records the props the node passes without needing a React Flow
// store, so handle type / position / visibility can be asserted.
jest.mock('@xyflow/react', () => ({
  ...jest.requireActual('@xyflow/react'),
  Handle: jest.fn().mockReturnValue(null),
}));

const mockHandle = jest.mocked(Handle);

const makeNodeProps = (
  overrides: Partial<NodeProps<Node<WorkflowBypassLaneData>>> = {},
  data: WorkflowBypassLaneData = {}
): NodeProps<Node<WorkflowBypassLaneData>> => ({
  id: 'bypass-1',
  type: 'bypassLane',
  data,
  selected: false,
  dragging: false,
  draggable: false,
  selectable: false,
  deletable: false,
  isConnectable: false,
  zIndex: 0,
  positionAbsoluteX: 0,
  positionAbsoluteY: 0,
  ...overrides,
});

const renderLane = (
  overrides: Partial<NodeProps<Node<WorkflowBypassLaneData>>> = {},
  data: WorkflowBypassLaneData = {}
) => render(<WorkflowGraphBypassLaneNode {...makeNodeProps(overrides, data)} />);

const handleProps = () => mockHandle.mock.calls.map(([props]) => props);

describe('WorkflowGraphBypassLaneNode', () => {
  beforeEach(() => {
    mockHandle.mockClear();
  });

  it('renders an invisible target handle on top and source handle on the bottom by default', () => {
    renderLane();

    expect(handleProps()).toEqual([
      expect.objectContaining({ type: 'target', position: Position.Top }),
      expect.objectContaining({ type: 'source', position: Position.Bottom }),
    ]);
  });

  it.each([
    ['TB', Position.Top, Position.Bottom, { top: 0, left: '50%' }],
    ['LR', Position.Left, Position.Right, { left: 0, top: '50%' }],
  ] as const)(
    'pins both handles to the same point with no size, so the edges meet (%s)',
    (_direction, targetPosition, sourcePosition, point) => {
      // React Flow reads the anchor from the handle's measured box. The default 6px boxes sit
      // 3px above (target) and 4px below (source) the 1px node, which left a gap in the editor.
      // Its 1px CSS border would still make a zero-size box 2x2, so the border goes too.
      renderLane({ targetPosition, sourcePosition });

      for (const { style } of handleProps()) {
        expect(style).toEqual(
          expect.objectContaining({
            opacity: 0,
            width: 0,
            height: 0,
            minWidth: 0,
            minHeight: 0,
            border: 0,
            transform: 'none',
            ...point,
          })
        );
      }
    }
  );

  it('uses the layout-provided handle positions (LR layouts)', () => {
    renderLane({ targetPosition: Position.Left, sourcePosition: Position.Right });

    const [target, source] = handleProps();
    expect(target).toEqual(expect.objectContaining({ type: 'target', position: Position.Left }));
    expect(source).toEqual(expect.objectContaining({ type: 'source', position: Position.Right }));
  });

  it('renders no interactive output: no buttons, links, focusable or labelled elements', () => {
    const { container } = renderLane();

    expect(
      container.querySelector('button, a, input, [role], [tabindex], [aria-label]')
    ).toBeNull();
    expect(container.textContent).toBe('');
  });

  it('draws nothing of its own, so the edges either side of it meet without a seam', () => {
    // A traversed lane used to draw a separate 1px bridge; it snapped to the pixel grid while the
    // edge strokes are anti-aliased, so it showed as an offset stub.
    const { container } = renderLane({}, { traversed: true });

    expect(container.children).toHaveLength(0);
  });
});
