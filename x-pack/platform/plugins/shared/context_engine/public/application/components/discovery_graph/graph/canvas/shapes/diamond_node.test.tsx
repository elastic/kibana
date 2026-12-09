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
  it('renders a focusable non-container node as a button with an accessible name', () => {
    const label = 'Preference';
    renderDiamondNode(
      createNodeProps('diamond', {
        ...baseData,
        level: 'type',
        label,
        count: 294,
        r: 60,
      })
    );

    const button = screen.getByRole('button', { name: 'Preference, 294' });
    expect(button).toBeInTheDocument();
    expect(screen.getByText('294')).toBeInTheDocument();
    expect(screen.getByText(label)).toHaveStyle({ textTransform: 'capitalize' });
  });

  it('renders a container without a button, hidden from assistive tech, and no visible label', () => {
    renderDiamondNode(
      createNodeProps('diamond', {
        ...baseData,
        level: 'type',
        label: 'Playbooks',
        count: 5,
        r: 60,
        isContainer: true,
        isLabelVisible: false,
      })
    );

    expect(screen.queryByRole('button')).not.toBeInTheDocument();
    expect(screen.queryByText('Playbooks')).not.toBeInTheDocument();
    const shell = document.querySelector('[aria-hidden="true"]');
    expect(shell).toBeInTheDocument();
    expect(shell).toHaveStyle({ pointerEvents: 'none' });
  });

  it('gives a selected container pointer-events auto', () => {
    renderDiamondNode(
      createNodeProps(
        'diamond',
        {
          ...baseData,
          level: 'type',
          label: 'Playbooks',
          r: 60,
          isContainer: true,
          isLabelVisible: false,
        },
        { selected: true }
      )
    );

    const shell = document.querySelector('[aria-hidden="true"]');
    expect(shell).toHaveStyle({ pointerEvents: 'auto' });
  });

  it('hides the label when isLabelVisible is false', () => {
    renderDiamondNode(
      createNodeProps('diamond', {
        ...baseData,
        level: 'type',
        label: 'Known issue',
        count: 3,
        r: 60,
        isLabelVisible: false,
      })
    );

    expect(screen.getByRole('button', { name: 'Known issue, 3' })).toBeInTheDocument();
    expect(screen.queryByText('Known issue')).not.toBeInTheDocument();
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

  it('applies the level dimmed opacity on the wrapper when isDimmed', () => {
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
