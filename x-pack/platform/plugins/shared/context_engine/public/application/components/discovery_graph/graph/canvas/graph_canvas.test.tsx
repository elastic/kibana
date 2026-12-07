/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { EuiProvider } from '@elastic/eui';
import { fireEvent, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { I18nProvider } from '@kbn/i18n-react';
import { ReactFlowProvider } from '@xyflow/react';
import React from 'react';
import type { RenderedNode } from '../../types';
import { DiscoveryGraphCanvas, type DiscoveryGraphCanvasProps } from './graph_canvas';
import type { DiscoveryFlowNode } from './to_flow_node';

const mockZoomIn = jest.fn();
const mockZoomOut = jest.fn();
const mockUseIsAtHome = jest.fn<boolean, []>();

interface MockReactFlowProps {
  nodes: readonly DiscoveryFlowNode[];
  colorMode?: string;
  onPaneClick?: (event: React.MouseEvent<Element>) => void;
  onNodeClick?: (event: React.MouseEvent, node: DiscoveryFlowNode) => void;
  children?: React.ReactNode;
}

jest.mock('./use_is_at_home', () => ({
  useIsAtHome: () => mockUseIsAtHome(),
}));

jest.mock('../../settings/discovery_graph_settings_flyout', () => ({
  DiscoveryGraphSettingsFlyout: ({ onClose }: { onClose: () => void }) => (
    <div data-test-subj="mockDiscoveryGraphSettingsFlyout">
      <button
        type="button"
        data-test-subj="mockDiscoveryGraphSettingsFlyoutClose"
        onClick={onClose}
      >
        Close settings
      </button>
    </div>
  ),
}));

jest.mock('../debug/discovery_graph_debug_overlay', () => ({
  DiscoveryGraphDebugOverlay: () => <div data-test-subj="mockDiscoveryGraphDebugOverlay" />,
}));

jest.mock('@xyflow/react', () => {
  const actual = jest.requireActual('@xyflow/react');
  return {
    ...actual,
    ReactFlow: ({ nodes, onPaneClick, onNodeClick, children, colorMode }: MockReactFlowProps) => (
      <div data-test-subj="mockDiscoveryReactFlow" data-color-mode={colorMode}>
        <div
          data-test-subj="mockDiscoveryReactFlowPane"
          onClick={onPaneClick}
          role="presentation"
        />
        {nodes.map((node) => (
          <button
            key={node.id}
            type="button"
            data-test-subj={`mockDiscoveryNode-${node.id}`}
            onClick={(event) => onNodeClick?.(event, node)}
          />
        ))}
        {children}
      </div>
    ),
    Background: () => <div data-test-subj="mockDiscoveryReactFlowBackground" />,
    Panel: ({ children }: { children?: React.ReactNode }) => (
      <div data-test-subj="mockDiscoveryReactFlowPanel">{children}</div>
    ),
    useReactFlow: () => ({
      zoomIn: mockZoomIn,
      zoomOut: mockZoomOut,
    }),
  };
});

const createDiscoveryNode = (
  overrides: Partial<RenderedNode['node']> = {}
): RenderedNode['node'] => ({
  id: 'fact',
  level: 'group',
  key: 'fact',
  label: 'Facts',
  count: 10,
  cx: 500,
  cy: 500,
  r: 120,
  ...overrides,
});

const createRenderedNode = (overrides: Partial<RenderedNode> = {}): RenderedNode => ({
  node: createDiscoveryNode(overrides.node),
  isContainer: false,
  isSelected: false,
  ...overrides,
});

const defaultProps = (): DiscoveryGraphCanvasProps => ({
  renderedNodes: [createRenderedNode()],
  isLoading: false,
  canFocusUp: true,
  onFocusChange: jest.fn(),
  onFocusUp: jest.fn(),
});

const renderCanvas = (overrides: Partial<DiscoveryGraphCanvasProps> = {}) =>
  render(
    <EuiProvider>
      <I18nProvider>
        <ReactFlowProvider>
          <DiscoveryGraphCanvas {...defaultProps()} {...overrides} />
        </ReactFlowProvider>
      </I18nProvider>
    </EuiProvider>
  );

describe('DiscoveryGraphCanvas', () => {
  beforeEach(() => {
    mockZoomIn.mockReset();
    mockZoomOut.mockReset();
    mockUseIsAtHome.mockReturnValue(false);
  });

  it('calls onFocusUp when the pane is clicked on empty space', () => {
    const onFocusUp = jest.fn();
    renderCanvas({ onFocusUp });

    fireEvent.click(screen.getByTestId('mockDiscoveryReactFlowPane'));

    expect(onFocusUp).toHaveBeenCalledTimes(1);
  });

  it('calls onFocusChange with the node id when a focusable non-container circle is clicked', () => {
    const onFocusChange = jest.fn();
    renderCanvas({
      onFocusChange,
      renderedNodes: [createRenderedNode({ node: createDiscoveryNode({ id: 'type-a' }) })],
    });

    fireEvent.click(screen.getByTestId('mockDiscoveryNode-type-a'));

    expect(onFocusChange).toHaveBeenCalledWith('type-a');
  });

  it('does not call onFocusChange when a container circle is clicked', () => {
    const onFocusChange = jest.fn();
    renderCanvas({
      onFocusChange,
      renderedNodes: [
        createRenderedNode({
          isContainer: true,
          node: createDiscoveryNode({ id: 'focused-type' }),
        }),
      ],
    });

    fireEvent.click(screen.getByTestId('mockDiscoveryNode-focused-type'));

    expect(onFocusChange).not.toHaveBeenCalled();
  });

  it('does not call onFocusChange when a KI node is clicked', () => {
    const onFocusChange = jest.fn();
    renderCanvas({
      onFocusChange,
      renderedNodes: [
        createRenderedNode({
          node: createDiscoveryNode({ id: 'ki-1', level: 'ki', label: 'idx:ki-1' }),
        }),
      ],
    });

    fireEvent.click(screen.getByTestId('mockDiscoveryNode-ki-1'));

    expect(onFocusChange).not.toHaveBeenCalled();
  });

  it('disables Back one level when canFocusUp is false', () => {
    renderCanvas({ canFocusUp: false });

    expect(screen.getByTestId('contextDiscoveryGraphGoUp')).toBeDisabled();
  });

  it('calls onFocusChange with undefined when Reset view is clicked', async () => {
    const user = userEvent.setup();
    const onFocusChange = jest.fn();
    renderCanvas({ onFocusChange });

    await user.click(screen.getByTestId('contextDiscoveryGraphHome'));

    expect(onFocusChange).toHaveBeenCalledWith(undefined);
  });

  it('renders the debug overlay inside React Flow', () => {
    renderCanvas();
    expect(screen.getByTestId('mockDiscoveryGraphDebugOverlay')).toBeInTheDocument();
  });

  it('opens the settings flyout from the control button', async () => {
    const user = userEvent.setup();
    renderCanvas();

    expect(screen.queryByTestId('mockDiscoveryGraphSettingsFlyout')).not.toBeInTheDocument();

    await user.click(screen.getByTestId('contextDiscoveryGraphSettings'));

    expect(screen.getByTestId('mockDiscoveryGraphSettingsFlyout')).toBeInTheDocument();
  });
});
