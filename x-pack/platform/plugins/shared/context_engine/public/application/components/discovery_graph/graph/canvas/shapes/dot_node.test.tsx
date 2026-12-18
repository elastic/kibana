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
import { LEVELS } from '../../levels';
import type { DiscoveryFlowNode, DiscoveryNodeData } from '../to_flow_node';
import { DotNode } from './dot_node';

const mockUseIsLargeOnScreen = jest.fn<boolean, [number, number]>();

jest.mock('../use_is_large_on_screen', () => ({
  useIsLargeOnScreen: (r: number, minRadiusPx: number) => mockUseIsLargeOnScreen(r, minRadiusPx),
}));

jest.mock('@xyflow/react', () => {
  const actual = jest.requireActual<typeof import('@xyflow/react')>('@xyflow/react');
  const NodeToolbar = ({
    children,
    isVisible,
  }: {
    children: React.ReactNode;
    isVisible?: boolean;
  }): React.ReactElement | null => (isVisible === false ? null : <div>{children}</div>);

  return {
    ...actual,
    NodeToolbar,
  };
});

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

const renderDotNode = (data: DiscoveryNodeData, options: { selected?: boolean } = {}) =>
  render(
    <EuiProvider>
      <ReactFlowProvider>
        <DotNode {...createDotNodeProps(data)} selected={options.selected ?? false} />
      </ReactFlowProvider>
    </EuiProvider>
  );

const KI_DOT_R = 3;

const KI_DATA: DiscoveryNodeData = {
  level: 'ki',
  groupId: 'fact',
  label: 'backing-1:ki-42',
  r: 40,
  dotR: KI_DOT_R,
  isContainer: false,
  isDimmed: false,
  isLabelVisible: true,
};

describe('DotNode', () => {
  beforeEach(() => {
    mockUseIsLargeOnScreen.mockReset();
  });

  it('exposes role img with an aria-label matching the node label', () => {
    mockUseIsLargeOnScreen.mockReturnValue(false);

    renderDotNode(KI_DATA);

    expect(screen.getByRole('img', { name: KI_DATA.label })).toBeInTheDocument();
  });

  it('sets title when the label is not shown', () => {
    mockUseIsLargeOnScreen.mockReturnValue(false);

    renderDotNode(KI_DATA);

    expect(screen.getByRole('img', { name: KI_DATA.label })).toHaveAttribute(
      'title',
      KI_DATA.label
    );
    expect(screen.queryByText(KI_DATA.label)).not.toBeInTheDocument();
  });

  it('shows the visible label only when isLabelVisible and useIsLargeOnScreen are true', () => {
    mockUseIsLargeOnScreen.mockReturnValue(true);

    renderDotNode(KI_DATA);

    const img = screen.getByRole('img', { name: KI_DATA.label });
    expect(img).not.toHaveAttribute('title');
    expect(screen.getByText(KI_DATA.label)).toBeInTheDocument();
    expect(mockUseIsLargeOnScreen).toHaveBeenCalledWith(KI_DATA.r, LEVELS.ki.labelMinRadiusPx);
  });

  it('does not show the visible label when isLabelVisible is false, even if useIsLargeOnScreen is true', () => {
    mockUseIsLargeOnScreen.mockReturnValue(true);

    renderDotNode({ ...KI_DATA, isLabelVisible: false });

    expect(screen.getByRole('img', { name: KI_DATA.label })).toHaveAttribute(
      'title',
      KI_DATA.label
    );
    expect(screen.queryByText(KI_DATA.label)).not.toBeInTheDocument();
  });

  it('sizes the dot from dotR and keeps the wrapper non-interactive', () => {
    mockUseIsLargeOnScreen.mockReturnValue(false);

    renderDotNode(KI_DATA);

    const dot = screen.getByRole('img', { name: KI_DATA.label });
    expect(dot).toHaveStyle({
      width: `${2 * KI_DOT_R}px`,
      pointerEvents: 'auto',
    });
    expect(dot.parentElement).toHaveStyle({ pointerEvents: 'none' });
  });

  it('outlines the dot with box-shadow instead of border', () => {
    mockUseIsLargeOnScreen.mockReturnValue(false);

    renderDotNode(KI_DATA);

    const dot = screen.getByRole('img', { name: KI_DATA.label });
    expect(window.getComputedStyle(dot).boxShadow).toMatch(
      /0 0 0 calc\(1px \/ var\(--discoveryGraphZoom\)\)/
    );
  });

  it('shows the selected ring only when the node is selected', () => {
    mockUseIsLargeOnScreen.mockReturnValue(false);

    const { rerender } = renderDotNode(KI_DATA, { selected: false });

    expect(screen.queryByTestId('contextDiscoveryGraphKiSelectedRing')).not.toBeInTheDocument();

    rerender(
      <EuiProvider>
        <ReactFlowProvider>
          <DotNode {...createDotNodeProps(KI_DATA)} selected />
        </ReactFlowProvider>
      </EuiProvider>
    );

    expect(screen.getByTestId('contextDiscoveryGraphKiSelectedRing')).toBeInTheDocument();
  });

  it('does not show the selected label when the node is not selected', () => {
    mockUseIsLargeOnScreen.mockReturnValue(true);

    renderDotNode(KI_DATA, { selected: false });

    expect(screen.queryByTestId('contextDiscoveryGraphKiSelectedLabel')).not.toBeInTheDocument();
  });

  it('shows the selected label once and hides the bottom ShapeLabel when selected', () => {
    mockUseIsLargeOnScreen.mockReturnValue(true);

    renderDotNode(KI_DATA, { selected: true });

    expect(screen.getByTestId('contextDiscoveryGraphKiSelectedLabel')).toBeInTheDocument();
    expect(screen.getAllByText(KI_DATA.label)).toHaveLength(1);
  });

  it('shows the selected label when the dot is too small for the normal label', () => {
    mockUseIsLargeOnScreen.mockReturnValue(false);

    renderDotNode(KI_DATA, { selected: true });

    expect(screen.getByTestId('contextDiscoveryGraphKiSelectedLabel')).toBeInTheDocument();
    expect(screen.getByText(KI_DATA.label)).toBeInTheDocument();
    expect(screen.getByRole('img', { name: KI_DATA.label })).not.toHaveAttribute('title');
  });

  it.each([
    { isDimmed: false, expectedOpacity: '1' },
    { isDimmed: true, expectedOpacity: String(LEVELS.ki.dimmedOpacity) },
  ])(
    'sets wrapper opacity to $expectedOpacity when isDimmed is $isDimmed',
    ({ isDimmed, expectedOpacity }) => {
      mockUseIsLargeOnScreen.mockReturnValue(false);

      renderDotNode({ ...KI_DATA, isDimmed });

      const wrapper = screen.getByRole('img', { name: KI_DATA.label }).parentElement;
      expect(wrapper).toHaveStyle({ opacity: expectedOpacity });
    }
  );

  it('uses the same dot width for different label-room radii when dotR matches', () => {
    mockUseIsLargeOnScreen.mockReturnValue(false);

    const dotWidth = `${2 * KI_DOT_R}px`;

    const { unmount } = renderDotNode(KI_DATA);
    expect(screen.getByRole('img', { name: KI_DATA.label })).toHaveStyle({ width: dotWidth });
    unmount();

    renderDotNode({ ...KI_DATA, r: 80 });
    expect(screen.getByRole('img', { name: KI_DATA.label })).toHaveStyle({ width: dotWidth });
  });
});
