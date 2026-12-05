/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { EuiProvider } from '@elastic/eui';
import { I18nProvider } from '@kbn/i18n-react';
import { render, screen } from '@testing-library/react';
import { ReactFlowProvider, type NodeProps } from '@xyflow/react';
import React from 'react';
import { CircleNode } from './circle_node';
import type { DiscoveryFlowNode } from './to_flow_node';
import type { DiscoveryNodeData } from './to_flow_node';

const baseNodeProps: Omit<NodeProps<DiscoveryFlowNode>, 'data' | 'selected' | 'type' | 'id'> = {
  dragging: false,
  zIndex: 1,
  selectable: false,
  deletable: false,
  draggable: false,
  isConnectable: false,
  positionAbsoluteX: 0,
  positionAbsoluteY: 0,
};

const createCircleNodeProps = (
  data: DiscoveryNodeData,
  options: { id?: string; selected?: boolean } = {}
): NodeProps<DiscoveryFlowNode> => ({
  ...baseNodeProps,
  id: options.id ?? 'test-node',
  type: 'circle',
  selected: options.selected ?? false,
  data,
});

const renderCircleNode = (props: NodeProps<DiscoveryFlowNode>) =>
  render(
    <EuiProvider>
      <I18nProvider>
        <ReactFlowProvider>
          <CircleNode {...props} />
        </ReactFlowProvider>
      </I18nProvider>
    </EuiProvider>
  );

describe('CircleNode', () => {
  it('renders a focusable non-container node as a button with an accessible name', () => {
    const label = 'Facts';
    renderCircleNode(
      createCircleNodeProps({
        level: 'group',
        label,
        count: 12,
        r: 80,
        isContainer: false,
      })
    );

    const button = screen.getByRole('button', { name: 'Facts, 12' });
    expect(button).toBeInTheDocument();
    expect(screen.getByText('12')).toBeInTheDocument();
  });

  it('renders a container without a button, hidden from assistive tech, and no visible label', () => {
    renderCircleNode(
      createCircleNodeProps({
        level: 'group',
        label: 'Facts',
        count: 5,
        r: 80,
        isContainer: true,
      })
    );

    expect(screen.queryByRole('button')).not.toBeInTheDocument();
    expect(screen.queryByText('Facts')).not.toBeInTheDocument();
    const shell = document.querySelector('[aria-hidden="true"]');
    expect(shell).toBeInTheDocument();
    expect(shell).toHaveStyle({ pointerEvents: 'none' });
  });

  it('gives a selected container pointer-events auto', () => {
    renderCircleNode(
      createCircleNodeProps(
        {
          level: 'type',
          label: 'Playbooks',
          r: 60,
          isContainer: true,
        },
        { selected: true }
      )
    );

    const shell = document.querySelector('[aria-hidden="true"]');
    expect(shell).toHaveStyle({ pointerEvents: 'auto' });
  });

  it('renders the count when provided', () => {
    renderCircleNode(
      createCircleNodeProps({
        level: 'type',
        label: 'Entities',
        count: 99,
        r: 70,
        isContainer: false,
      })
    );

    expect(screen.getByText('99')).toBeInTheDocument();
  });

  it('does not render a button for a non-focusable KI-level node', () => {
    renderCircleNode(
      createCircleNodeProps({
        level: 'ki',
        label: 'doc:1',
        r: 20,
        isContainer: false,
      })
    );

    expect(screen.queryByRole('button')).not.toBeInTheDocument();
    expect(screen.getByText('doc:1')).toBeInTheDocument();
  });
});
