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
import { LEVELS } from '../../levels';
import type { DiscoveryFlowNode, DiscoveryNodeData } from '../to_flow_node';
import { DiamondNode } from './diamond_node';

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

const baseData = {
  groupId: 'fact' as const,
  isDimmed: false,
  isLabelVisible: true,
  isContainer: false,
};

const createNodeProps = (
  type: 'circle' | 'diamond',
  data: DiscoveryNodeData,
  options: { id?: string; selected?: boolean } = {}
): NodeProps<DiscoveryFlowNode> => ({
  ...baseNodeProps,
  id: options.id ?? 'test-node',
  type,
  selected: options.selected ?? false,
  data,
});

const renderDiamondNode = (props: NodeProps<DiscoveryFlowNode>) =>
  render(
    <EuiProvider>
      <I18nProvider>
        <ReactFlowProvider>
          <DiamondNode {...props} />
        </ReactFlowProvider>
      </I18nProvider>
    </EuiProvider>
  );

describe('DiamondNode', () => {
  it('renders a focusable type as a button with an accessible name', () => {
    renderDiamondNode(
      createNodeProps('diamond', {
        ...baseData,
        level: 'type',
        label: 'Preference',
        count: 294,
        r: 60,
      })
    );

    expect(screen.getByRole('button', { name: 'Preference, 294' })).toBeInTheDocument();
    expect(screen.getByText('294')).toBeInTheDocument();
  });

  it('shows the label when isLabelVisible is true', () => {
    renderDiamondNode(
      createNodeProps('diamond', {
        ...baseData,
        level: 'type',
        label: 'Known issue',
        count: 42,
        r: 60,
        isLabelVisible: true,
      })
    );

    expect(screen.getByText('Known issue')).toHaveStyle({ textTransform: 'capitalize' });
  });

  it('applies the type dimmed opacity when isDimmed', () => {
    renderDiamondNode(
      createNodeProps('diamond', {
        ...baseData,
        level: 'type',
        label: 'Preference',
        r: 60,
        isDimmed: true,
      })
    );

    const wrapper = screen.getByRole('button', { name: 'Preference' }).parentElement;
    expect(wrapper).not.toBeNull();
    if (wrapper instanceof HTMLElement) {
      expect(window.getComputedStyle(wrapper).opacity).toBe(String(LEVELS.type.dimmedOpacity));
    }
  });
});
