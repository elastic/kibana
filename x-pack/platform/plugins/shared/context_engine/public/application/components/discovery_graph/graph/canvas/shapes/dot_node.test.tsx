/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { EuiProvider } from '@elastic/eui';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { ReactFlowProvider, type NodeProps } from '@xyflow/react';
import React from 'react';
import { LEVELS } from '../../levels';
import { HoverCardActionsContext } from '../hover_card/hover_card_context';
import type { DiscoveryFlowNode, DiscoveryNodeData } from '../to_flow_node';
import { DotNode } from './dot_node';

const mockUseIsLargeOnScreen = jest.fn<boolean, [number, number]>();

jest.mock('../use_is_large_on_screen', () => ({
  useIsLargeOnScreen: (r: number, minRadiusPx: number) => mockUseIsLargeOnScreen(r, minRadiusPx),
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

const createHoverActions = () => ({
  show: jest.fn(),
  showOnFocus: jest.fn(),
  hide: jest.fn(),
});

const renderDotNodeWithHover = (data: DiscoveryNodeData, nodeId = 'ki-node') => {
  const hoverActions = createHoverActions();
  render(
    <EuiProvider>
      <ReactFlowProvider>
        <HoverCardActionsContext.Provider value={hoverActions}>
          <DotNode {...createDotNodeProps(data)} id={nodeId} />
        </HoverCardActionsContext.Provider>
      </ReactFlowProvider>
    </EuiProvider>
  );
  return hoverActions;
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

  it('does not set title when the label is not shown', () => {
    mockUseIsLargeOnScreen.mockReturnValue(false);

    renderDotNode(KI_DATA);

    const dot = screen.getByRole('img', { name: KI_DATA.label });
    expect(dot).not.toHaveAttribute('title');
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

    expect(screen.getByRole('img', { name: KI_DATA.label })).not.toHaveAttribute('title');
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

  it('uses the same dot width for different label-room radii when dotR matches', () => {
    mockUseIsLargeOnScreen.mockReturnValue(false);

    const dotWidth = `${2 * KI_DOT_R}px`;

    const { unmount } = renderDotNode(KI_DATA);
    expect(screen.getByRole('img', { name: KI_DATA.label })).toHaveStyle({ width: dotWidth });
    unmount();

    renderDotNode({ ...KI_DATA, r: 80 });
    expect(screen.getByRole('img', { name: KI_DATA.label })).toHaveStyle({ width: dotWidth });
  });

  it('calls show with node id and pointer position on mouse enter', async () => {
    mockUseIsLargeOnScreen.mockReturnValue(false);
    const user = userEvent.setup();
    const { show } = renderDotNodeWithHover(KI_DATA, 'ki-node');

    const dot = screen.getByRole('img', { name: KI_DATA.label });
    await user.hover(dot);

    expect(show).toHaveBeenCalledWith(
      'ki-node',
      expect.objectContaining({ x: expect.any(Number), y: expect.any(Number) })
    );
  });

  it('calls hide on mouse leave', async () => {
    mockUseIsLargeOnScreen.mockReturnValue(false);
    const user = userEvent.setup();
    const { hide } = renderDotNodeWithHover(KI_DATA);

    const dot = screen.getByRole('img', { name: KI_DATA.label });
    await user.hover(dot);
    await user.unhover(dot);

    expect(hide).toHaveBeenCalled();
  });

  it('does not set aria-describedby on the dot', () => {
    mockUseIsLargeOnScreen.mockReturnValue(false);
    renderDotNodeWithHover(KI_DATA);

    const dot = screen.getByRole('img', { name: KI_DATA.label });
    expect(dot).not.toHaveAttribute('aria-describedby');
  });

  it('does not attach hover handlers when the node is a container', async () => {
    mockUseIsLargeOnScreen.mockReturnValue(false);
    const user = userEvent.setup();
    const { show, hide } = renderDotNodeWithHover({ ...KI_DATA, isContainer: true });

    const dot = screen.getByRole('img', { name: KI_DATA.label });
    await user.hover(dot);
    await user.unhover(dot);

    expect(show).not.toHaveBeenCalled();
    expect(hide).not.toHaveBeenCalled();
  });

  it('does not attach hover handlers when the node is dimmed', async () => {
    mockUseIsLargeOnScreen.mockReturnValue(false);
    const user = userEvent.setup();
    const { show, hide } = renderDotNodeWithHover({ ...KI_DATA, isDimmed: true });

    const dot = screen.getByRole('img', { name: KI_DATA.label });
    await user.hover(dot);
    await user.unhover(dot);

    expect(show).not.toHaveBeenCalled();
    expect(hide).not.toHaveBeenCalled();
  });
});
