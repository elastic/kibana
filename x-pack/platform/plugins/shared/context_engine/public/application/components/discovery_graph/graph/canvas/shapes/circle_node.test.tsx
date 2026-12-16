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
import { CircleNode } from './circle_node';

const mockUseIsLargeOnScreen = jest.fn<boolean, [number, number]>();

jest.mock('../use_is_large_on_screen', () => ({
  useIsLargeOnScreen: (r: number, minRadiusPx: number) => mockUseIsLargeOnScreen(r, minRadiusPx),
}));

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
  beforeEach(() => {
    mockUseIsLargeOnScreen.mockReturnValue(true);
  });

  it('renders a focusable non-container node as a button with an accessible name', () => {
    const label = 'Facts';
    renderCircleNode(
      createNodeProps('circle', {
        ...baseData,
        level: 'group',
        label,
        count: 12,
        r: 80,
      })
    );

    const button = screen.getByRole('button', { name: 'Facts, 12' });
    expect(button).toBeInTheDocument();
    expect(screen.getByText('12')).toBeInTheDocument();
    expect(screen.getByText('Facts')).toHaveStyle({ textTransform: 'capitalize' });
  });

  it('renders a container without a button, hidden from assistive tech, and no visible label', () => {
    renderCircleNode(
      createNodeProps('circle', {
        ...baseData,
        level: 'group',
        label: 'Facts',
        count: 5,
        r: 80,
        isContainer: true,
        isLabelVisible: false,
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
      createNodeProps(
        'circle',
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
    renderCircleNode(
      createNodeProps('circle', {
        ...baseData,
        level: 'group',
        label: 'Facts',
        count: 3,
        r: 80,
        isLabelVisible: false,
      })
    );

    expect(screen.getByRole('button', { name: 'Facts, 3' })).toBeInTheDocument();
    expect(screen.queryByText('Facts')).not.toBeInTheDocument();
  });

  it('applies the level dimmed opacity on the wrapper when isDimmed', () => {
    renderCircleNode(
      createNodeProps('circle', {
        ...baseData,
        level: 'group',
        label: 'Facts',
        r: 80,
        isDimmed: true,
      })
    );

    const wrapper = screen.getByRole('button', { name: 'Facts' }).parentElement;
    expect(wrapper).not.toBeNull();
    if (wrapper instanceof HTMLElement) {
      expect(window.getComputedStyle(wrapper).opacity).toBe(String(LEVELS.group.dimmedOpacity));
    }
  });

  it('shows the group label at any on-screen size (labelMinRadiusPx is zero)', () => {
    const label = 'Facts';
    const r = 80;
    const simulatedZoom = 0.25;
    mockUseIsLargeOnScreen.mockImplementation(
      (nodeR, minRadiusPx) => nodeR * simulatedZoom >= minRadiusPx
    );

    renderCircleNode(
      createNodeProps('circle', {
        ...baseData,
        level: 'group',
        label,
        count: 7,
        r,
      })
    );

    expect(mockUseIsLargeOnScreen).toHaveBeenCalledWith(r, LEVELS.group.labelMinRadiusPx);
    expect(screen.getByText(label)).toBeInTheDocument();
  });

  it('styles the shape with inset box-shadow instead of border', () => {
    renderCircleNode(
      createNodeProps('circle', {
        ...baseData,
        level: 'group',
        label: 'Facts',
        r: 80,
      })
    );

    const button = screen.getByRole('button', { name: 'Facts' });
    expect(window.getComputedStyle(button).boxShadow).toMatch(
      /inset 0 0 0 calc\(1px \/ var\(--discoveryGraphZoom\)\)/
    );
  });
});
