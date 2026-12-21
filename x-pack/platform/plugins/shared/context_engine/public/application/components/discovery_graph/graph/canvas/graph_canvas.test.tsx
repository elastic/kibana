/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { EuiProvider } from '@elastic/eui';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { Viewport } from '@xyflow/react';
import { I18nProvider } from '@kbn/i18n-react';
import React, { forwardRef } from 'react';
import { INITIAL_VIEWPORT, ZOOM_CSS_VARIABLE } from '../../constants';
import type {
  DiscoveryEdge,
  DiscoveryEdgeDestination,
  DiscoveryEdgeLink,
  GroupNode,
  KiNode,
  RenderedNode,
} from '../../types';
import {
  EDGE_INTERACTION_WIDTH,
  EDGE_STROKE_WIDTH,
  EDGE_STROKE_WIDTH_HOVER,
} from './edges/edge_constants';
import type { DiscoveryFlowEdge } from './edges/to_flow_edge';
import { HoverCardActionsContext, type HoverCardActions } from './hover_card/hover_card_context';
import { DiscoveryGraphCanvas, type DiscoveryGraphCanvasProps } from './graph_canvas';
import type { DiscoveryFlowNode } from './to_flow_node';

jest.mock('./edges/get_edge_label_position', () => ({
  getEdgeLabelFlowPosition: () => ({ x: 0, y: 0 }),
}));

jest.mock('./use_canvas_colors', () => ({
  useCanvasColors: () => ({
    background: '#mock-bg',
    grid: '#mock-grid',
  }),
}));

jest.mock('./edges/discovery_edge_menu', () => ({
  DiscoveryEdgeMenu: ({
    links,
    onSelect,
    onClose,
  }: {
    links: readonly DiscoveryEdgeLink[];
    onSelect: (destination: DiscoveryEdgeDestination) => void;
    onClose: () => void;
  }) => (
    <div data-test-subj="mockDiscoveryEdgeMenu">
      {links.map((link, index) => (
        <button
          key={link.destination.kiNodeId}
          type="button"
          data-test-subj={`mockDiscoveryEdgeMenuLink-${index}`}
          onClick={() => onSelect(link.destination)}
        />
      ))}
      <button type="button" data-test-subj="mockDiscoveryEdgeMenuClose" onClick={onClose} />
    </div>
  ),
}));

const mockZoomIn = jest.fn();
const mockZoomOut = jest.fn();
const mockGetViewport = jest.fn<Viewport, []>();
const mockUseIsAtHome = jest.fn<boolean, []>();

type MoveHandler = (event: MouseEvent | TouchEvent | WheelEvent | null, viewport: Viewport) => void;

interface MockReactFlowProps {
  nodes: readonly DiscoveryFlowNode[];
  edges?: readonly DiscoveryFlowEdge[];
  onPaneClick?: (event: React.MouseEvent<Element>) => void;
  onNodeClick?: (event: React.MouseEvent, node: DiscoveryFlowNode) => void;
  onEdgeClick?: (event: React.MouseEvent, edge: DiscoveryFlowEdge) => void;
  onEdgeMouseEnter?: (event: React.MouseEvent, edge: DiscoveryFlowEdge) => void;
  onEdgeMouseLeave?: (event: React.MouseEvent, edge: DiscoveryFlowEdge) => void;
  onNodeMouseEnter?: (event: React.MouseEvent, node: DiscoveryFlowNode) => void;
  onNodeMouseLeave?: (event: React.MouseEvent, node: DiscoveryFlowNode) => void;
  onMove?: MoveHandler;
  onMoveStart?: () => void;
  children?: React.ReactNode;
}

const mockGetState = jest.fn<{ transform: readonly [number, number, number] }, []>();
const mockSubscribe = jest.fn<
  () => void,
  [(state: { transform: readonly [number, number, number] }) => void]
>();
const mockUnsubscribe = jest.fn();

// Captured on every render so tests can invoke onMove directly with chosen viewports.
let lastReactFlowProps: MockReactFlowProps | undefined;

jest.mock('./use_is_at_home', () => ({
  useIsAtHome: () => mockUseIsAtHome(),
}));

jest.mock('@xyflow/react', () => {
  const actual = jest.requireActual('@xyflow/react');
  return {
    ...actual,
    useStoreApi: () => ({
      getState: mockGetState,
      subscribe: mockSubscribe,
    }),
    ReactFlow: forwardRef<HTMLDivElement, MockReactFlowProps>((props, ref) => {
      lastReactFlowProps = props;
      const {
        nodes,
        edges,
        onPaneClick,
        onNodeClick,
        onNodeMouseEnter,
        onNodeMouseLeave,
        onEdgeClick,
        onEdgeMouseEnter,
        onEdgeMouseLeave,
        children,
      } = props;
      return (
        <div ref={ref} data-test-subj="mockDiscoveryReactFlow">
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
              onMouseEnter={(event) => onNodeMouseEnter?.(event, node)}
              onMouseLeave={(event) => onNodeMouseLeave?.(event, node)}
            />
          ))}
          {edges?.map((edge) => (
            <button
              key={edge.id}
              type="button"
              data-test-subj={`mockDiscoveryEdge-${edge.id}`}
              onClick={(event) => onEdgeClick?.(event, edge)}
              onMouseEnter={(event) => onEdgeMouseEnter?.(event, edge)}
              onMouseLeave={(event) => onEdgeMouseLeave?.(event, edge)}
            />
          ))}
          {children}
        </div>
      );
    }),
    Panel: ({ children }: { children?: React.ReactNode }) => (
      <div data-test-subj="mockDiscoveryReactFlowPanel">{children}</div>
    ),
    EdgeLabelRenderer: ({ children }: { children?: React.ReactNode }) => (
      <div data-test-subj="mockDiscoveryEdgeLabelRenderer">{children}</div>
    ),
    useReactFlow: () => ({
      zoomIn: mockZoomIn,
      zoomOut: mockZoomOut,
      getViewport: mockGetViewport,
    }),
  };
});

const USER_MOVE_VIEWPORT: Viewport = { x: 100, y: 200, zoom: 1.5 };
const AFTER_ZOOM_VIEWPORT: Viewport = { x: 0, y: 0, zoom: 2 };

const createGroupNode = (overrides: Partial<GroupNode> = {}): GroupNode => ({
  id: 'fact',
  level: 'group',
  groupId: 'fact',
  key: 'fact',
  label: 'Facts',
  count: 10,
  cx: 500,
  cy: 500,
  r: 120,
  ...overrides,
});

const createKiNode = (overrides: Partial<KiNode> = {}): KiNode => ({
  id: 'ki-1',
  level: 'ki',
  groupId: 'fact',
  key: 'idx:ki-1',
  label: 'idx:ki-1',
  parentId: 'type:fact.query',
  cx: 500,
  cy: 500,
  r: 120,
  ki: { id: 'ki-1', index: 'idx' },
  ...overrides,
});

const createRenderedNode = (overrides: Partial<RenderedNode> = {}): RenderedNode => ({
  node: createGroupNode(),
  isContainer: false,
  isSelected: false,
  isDimmed: false,
  isLabelVisible: true,
  ...overrides,
});

const createDiscoveryEdgeLink = (
  overrides: Partial<DiscoveryEdgeLink> = {}
): DiscoveryEdgeLink => ({
  label: 'Referenced KI',
  relation: 'relates_to',
  typeLabel: 'Playbook',
  groupId: 'fact',
  destination: { focusId: 'type-a', kiNodeId: 'ki-target' },
  ...overrides,
});

const createDiscoveryEdge = (
  overrides: Partial<Omit<DiscoveryEdge, 'links'>> & {
    links?: readonly DiscoveryEdgeLink[];
  } = {}
): DiscoveryEdge => {
  const { links: linksOverride, ...rest } = overrides;
  const links = linksOverride ?? [createDiscoveryEdgeLink()];
  const [first, ...restLinks] = links;
  return {
    id: 'edge-ki-ref',
    sourceId: 'ki-source',
    targetId: 'ki-target',
    targetGroupId: 'fact',
    links: [first, ...restLinks],
    ...rest,
  };
};

const defaultProps = (): DiscoveryGraphCanvasProps => ({
  renderedNodes: [createRenderedNode()],
  edges: [],
  isLoading: false,
  canFocusUp: true,
  onFocusChange: jest.fn(),
  onKiSelect: jest.fn(),
  onKiDeselect: jest.fn(),
  onFocusUp: jest.fn(),
  onEdgeNavigate: jest.fn(),
  areConnectionsTruncated: false,
  onUserMove: jest.fn(),
});

const renderCanvas = (
  overrides: Partial<DiscoveryGraphCanvasProps> = {},
  hoverActions?: HoverCardActions
) => {
  const canvas = <DiscoveryGraphCanvas {...defaultProps()} {...overrides} />;
  return render(
    <EuiProvider>
      <I18nProvider>
        {hoverActions === undefined ? (
          canvas
        ) : (
          <HoverCardActionsContext.Provider value={hoverActions}>
            {canvas}
          </HoverCardActionsContext.Provider>
        )}
      </I18nProvider>
    </EuiProvider>
  );
};

describe('DiscoveryGraphCanvas', () => {
  beforeEach(() => {
    mockZoomIn.mockReset();
    mockZoomOut.mockReset();
    mockGetViewport.mockReset();
    mockUseIsAtHome.mockReturnValue(false);
    mockGetState.mockReset();
    mockSubscribe.mockReset();
    mockUnsubscribe.mockReset();
    mockSubscribe.mockReturnValue(mockUnsubscribe);
    mockGetState.mockReturnValue({
      transform: [0, 0, INITIAL_VIEWPORT.zoom],
    });
    mockZoomIn.mockResolvedValue(true);
    mockZoomOut.mockResolvedValue(true);
    mockGetViewport.mockReturnValue(AFTER_ZOOM_VIEWPORT);
    lastReactFlowProps = undefined;
  });

  it('calls show with the node id when a node is hovered', () => {
    const show = jest.fn();
    const hide = jest.fn();
    renderCanvas(
      {
        renderedNodes: [createRenderedNode({ node: createGroupNode({ id: 'group-hover' }) })],
      },
      { show, showOnFocus: jest.fn(), hide, setNotices: jest.fn() }
    );

    const nodeButton = screen.getByTestId('mockDiscoveryNode-group-hover');

    fireEvent.mouseEnter(nodeButton);

    expect(show).toHaveBeenCalledWith('group-hover', nodeButton);
  });

  it('calls onFocusUp when the pane is clicked on empty space', () => {
    const onFocusUp = jest.fn();
    renderCanvas({ onFocusUp });

    fireEvent.click(screen.getByTestId('mockDiscoveryReactFlowPane'));

    expect(onFocusUp).toHaveBeenCalledTimes(1);
  });

  it('calls onFocusChange with the node id when a focusable non-container node is clicked', () => {
    const onFocusChange = jest.fn();
    const onKiDeselect = jest.fn();
    renderCanvas({
      onFocusChange,
      onKiDeselect,
      renderedNodes: [createRenderedNode({ node: createGroupNode({ id: 'type-a' }) })],
    });

    fireEvent.click(screen.getByTestId('mockDiscoveryNode-type-a'));

    expect(onFocusChange).toHaveBeenCalledWith('type-a');
    expect(onKiDeselect).not.toHaveBeenCalled();
  });

  it('calls onKiDeselect and not onFocusChange when a container node is clicked', () => {
    const onFocusChange = jest.fn();
    const onKiDeselect = jest.fn();
    const onKiSelect = jest.fn();
    renderCanvas({
      onFocusChange,
      onKiDeselect,
      onKiSelect,
      renderedNodes: [
        createRenderedNode({
          isContainer: true,
          node: createGroupNode({ id: 'focused-type' }),
        }),
      ],
    });

    fireEvent.click(screen.getByTestId('mockDiscoveryNode-focused-type'));

    expect(onKiDeselect).toHaveBeenCalledTimes(1);
    expect(onFocusChange).not.toHaveBeenCalled();
    expect(onKiSelect).not.toHaveBeenCalled();
  });

  it('calls onKiSelect when a KI node is clicked and does not call onFocusChange or onKiDeselect', () => {
    const onFocusChange = jest.fn();
    const onKiSelect = jest.fn();
    const onKiDeselect = jest.fn();
    renderCanvas({
      onFocusChange,
      onKiSelect,
      onKiDeselect,
      renderedNodes: [
        createRenderedNode({
          node: createKiNode(),
        }),
      ],
    });

    fireEvent.click(screen.getByTestId('mockDiscoveryNode-ki-1'));

    expect(onKiSelect).toHaveBeenCalledWith('ki-1');
    expect(onFocusChange).not.toHaveBeenCalled();
    expect(onKiDeselect).not.toHaveBeenCalled();
  });

  it('does not call onKiSelect when a group node is clicked', () => {
    const onKiSelect = jest.fn();
    const onKiDeselect = jest.fn();
    renderCanvas({
      onKiSelect,
      onKiDeselect,
      renderedNodes: [createRenderedNode({ node: createGroupNode({ id: 'fact' }) })],
    });

    fireEvent.click(screen.getByTestId('mockDiscoveryNode-fact'));

    expect(onKiSelect).not.toHaveBeenCalled();
    expect(onKiDeselect).not.toHaveBeenCalled();
  });

  it('passes discovery edges converted for React Flow', () => {
    const discoveryEdge = createDiscoveryEdge();
    renderCanvas({ edges: [discoveryEdge] });

    expect(lastReactFlowProps?.edges?.[0]).toMatchObject({
      id: discoveryEdge.id,
      type: 'simplebezier',
      interactionWidth: EDGE_INTERACTION_WIDTH,
      data: { edge: discoveryEdge },
      ariaLabel: 'Go to Referenced KI',
      style: { strokeWidth: EDGE_STROKE_WIDTH },
    });
  });

  it('highlights a hovered edge in flow edge style', () => {
    const discoveryEdge = createDiscoveryEdge();
    renderCanvas({ edges: [discoveryEdge] });

    fireEvent.mouseEnter(screen.getByTestId('mockDiscoveryEdge-edge-ki-ref'));

    expect(lastReactFlowProps?.edges?.[0]?.style).toEqual(
      expect.objectContaining({ strokeWidth: EDGE_STROKE_WIDTH_HOVER })
    );

    fireEvent.mouseLeave(screen.getByTestId('mockDiscoveryEdge-edge-ki-ref'));

    expect(lastReactFlowProps?.edges?.[0]?.style).toEqual(
      expect.objectContaining({ strokeWidth: EDGE_STROKE_WIDTH })
    );
  });

  it('renders relation labels when source and target nodes are on the canvas', () => {
    const discoveryEdge = createDiscoveryEdge({
      links: [createDiscoveryEdgeLink({ relation: 'upgrades_to' })],
    });
    renderCanvas({
      edges: [discoveryEdge],
      renderedNodes: [
        createRenderedNode({ node: createKiNode({ id: 'ki-source', cx: 10, cy: 20 }) }),
        createRenderedNode({ node: createKiNode({ id: 'ki-target', cx: 110, cy: 220 }) }),
      ],
    });

    expect(screen.getByTestId('contextDiscoveryGraphEdgeLabel-edge-ki-ref')).toHaveTextContent(
      'Upgrades to'
    );
  });

  it('renders merged count labels and aria labels when multiple KIs share an edge', () => {
    const discoveryEdge = createDiscoveryEdge({
      id: 'edge-merged',
      links: [
        createDiscoveryEdgeLink({ destination: { focusId: 'type-a', kiNodeId: 'ki-1' } }),
        createDiscoveryEdgeLink({ destination: { focusId: 'type-b', kiNodeId: 'ki-2' } }),
        createDiscoveryEdgeLink({ destination: { focusId: 'type-c', kiNodeId: 'ki-3' } }),
      ],
    });
    renderCanvas({
      edges: [discoveryEdge],
      renderedNodes: [
        createRenderedNode({ node: createKiNode({ id: 'ki-source', cx: 10, cy: 20 }) }),
        createRenderedNode({ node: createKiNode({ id: 'ki-target', cx: 110, cy: 220 }) }),
      ],
    });

    expect(screen.getByTestId('contextDiscoveryGraphEdgeLabel-edge-merged')).toHaveTextContent(
      '3 connections'
    );
    expect(lastReactFlowProps?.edges?.[0]).toMatchObject({
      ariaLabel: 'Show 3 connected Knowledge documents',
    });
  });

  it('calls onEdgeNavigate with the link destination when a single-link edge is clicked', () => {
    const destination = { focusId: 'type-a', kiNodeId: 'ki-target' };
    const discoveryEdge = createDiscoveryEdge({
      links: [createDiscoveryEdgeLink({ destination })],
    });
    const onEdgeNavigate = jest.fn();
    renderCanvas({ edges: [discoveryEdge], onEdgeNavigate });

    fireEvent.click(screen.getByTestId('mockDiscoveryEdge-edge-ki-ref'));

    expect(onEdgeNavigate).toHaveBeenCalledWith(destination);
    expect(screen.queryByTestId('mockDiscoveryEdgeMenu')).not.toBeInTheDocument();
  });

  it('opens the edge menu and does not navigate when a multi-link edge is clicked', () => {
    const discoveryEdge = createDiscoveryEdge({
      links: [
        createDiscoveryEdgeLink({ destination: { focusId: 'type-a', kiNodeId: 'ki-1' } }),
        createDiscoveryEdgeLink({ destination: { focusId: 'type-b', kiNodeId: 'ki-2' } }),
      ],
    });
    const onEdgeNavigate = jest.fn();
    renderCanvas({ edges: [discoveryEdge], onEdgeNavigate });

    fireEvent.click(screen.getByTestId('mockDiscoveryEdge-edge-ki-ref'), {
      clientX: 50,
      clientY: 60,
    });

    expect(onEdgeNavigate).not.toHaveBeenCalled();
    expect(screen.getByTestId('mockDiscoveryEdgeMenu')).toBeInTheDocument();
  });

  it('navigates and closes the menu when a menu row is selected', () => {
    const firstDestination = { focusId: 'type-a', kiNodeId: 'ki-1' };
    const discoveryEdge = createDiscoveryEdge({
      links: [
        createDiscoveryEdgeLink({ destination: firstDestination }),
        createDiscoveryEdgeLink({ destination: { focusId: 'type-b', kiNodeId: 'ki-2' } }),
      ],
    });
    const onEdgeNavigate = jest.fn();
    renderCanvas({ edges: [discoveryEdge], onEdgeNavigate });

    fireEvent.click(screen.getByTestId('mockDiscoveryEdge-edge-ki-ref'));

    fireEvent.click(screen.getByTestId('mockDiscoveryEdgeMenuLink-0'));

    expect(onEdgeNavigate).toHaveBeenCalledWith(firstDestination);
    expect(screen.queryByTestId('mockDiscoveryEdgeMenu')).not.toBeInTheDocument();
  });

  it('closes the edge menu on React Flow onMoveStart', () => {
    const discoveryEdge = createDiscoveryEdge({
      links: [
        createDiscoveryEdgeLink({ destination: { focusId: 'type-a', kiNodeId: 'ki-1' } }),
        createDiscoveryEdgeLink({ destination: { focusId: 'type-b', kiNodeId: 'ki-2' } }),
      ],
    });
    renderCanvas({ edges: [discoveryEdge] });

    fireEvent.click(screen.getByTestId('mockDiscoveryEdge-edge-ki-ref'));
    expect(screen.getByTestId('mockDiscoveryEdgeMenu')).toBeInTheDocument();

    act(() => {
      lastReactFlowProps?.onMoveStart?.();
    });

    expect(screen.queryByTestId('mockDiscoveryEdgeMenu')).not.toBeInTheDocument();
  });

  it('closes the edge menu when the open edge is no longer in edges', () => {
    const discoveryEdge = createDiscoveryEdge({
      id: 'edge-to-remove',
      links: [
        createDiscoveryEdgeLink({ destination: { focusId: 'type-a', kiNodeId: 'ki-1' } }),
        createDiscoveryEdgeLink({ destination: { focusId: 'type-b', kiNodeId: 'ki-2' } }),
      ],
    });
    const { rerender } = renderCanvas({ edges: [discoveryEdge] });

    fireEvent.click(screen.getByTestId('mockDiscoveryEdge-edge-to-remove'));
    expect(screen.getByTestId('mockDiscoveryEdgeMenu')).toBeInTheDocument();

    rerender(
      <EuiProvider>
        <I18nProvider>
          <DiscoveryGraphCanvas {...defaultProps()} edges={[]} />
        </I18nProvider>
      </EuiProvider>
    );

    expect(screen.queryByTestId('mockDiscoveryEdgeMenu')).not.toBeInTheDocument();
  });

  it('disables Back one level when canFocusUp is false', () => {
    renderCanvas({ canFocusUp: false });

    expect(screen.getByTestId('contextDiscoveryGraphGoUp')).toBeDisabled();
  });

  it('renders the graph legend on the canvas', () => {
    renderCanvas();

    expect(screen.getByTestId('contextDiscoveryGraphLegend')).toBeInTheDocument();
  });

  it('calls onFocusChange with undefined when Reset zoom is clicked', async () => {
    const user = userEvent.setup();
    const onFocusChange = jest.fn();
    renderCanvas({ onFocusChange });

    await user.click(screen.getByTestId('contextDiscoveryGraphHome'));

    expect(onFocusChange).toHaveBeenCalledWith(undefined);
  });

  it('sets the zoom CSS variable on the React Flow wrapper from the store', () => {
    let listener: ((state: { transform: readonly [number, number, number] }) => void) | undefined;
    mockSubscribe.mockImplementation((onStoreChange) => {
      listener = onStoreChange;
      return mockUnsubscribe;
    });

    renderCanvas();

    const flow = screen.getByTestId('mockDiscoveryReactFlow');
    expect(flow.style.getPropertyValue(ZOOM_CSS_VARIABLE)).toBe(String(INITIAL_VIEWPORT.zoom));

    listener?.({ transform: [0, 0, 0.35] });
    expect(flow.style.getPropertyValue(ZOOM_CSS_VARIABLE)).toBe('0.35');
  });

  it('calls onUserMove with the viewport on a user-driven onMove', () => {
    const onUserMove = jest.fn();
    renderCanvas({ onUserMove });

    lastReactFlowProps?.onMove?.(new WheelEvent('wheel'), USER_MOVE_VIEWPORT);

    expect(onUserMove).toHaveBeenCalledWith(USER_MOVE_VIEWPORT);
  });

  it('does not call onUserMove on a programmatic onMove (null event)', () => {
    const onUserMove = jest.fn();
    renderCanvas({ onUserMove });

    lastReactFlowProps?.onMove?.(null, USER_MOVE_VIEWPORT);

    expect(onUserMove).not.toHaveBeenCalled();
  });

  it.each([
    ['zoom in', 'contextDiscoveryGraphZoomIn', mockZoomIn],
    ['zoom out', 'contextDiscoveryGraphZoomOut', mockZoomOut],
  ] as const)(
    'calls %s with the duration option and then onUserMove with getViewport',
    async (_label, testSubj, zoomFn) => {
      const onUserMove = jest.fn();
      const user = userEvent.setup();
      renderCanvas({ onUserMove });

      await user.click(screen.getByTestId(testSubj));

      expect(zoomFn).toHaveBeenCalledWith({ duration: expect.any(Number) });
      await waitFor(() => {
        expect(onUserMove).toHaveBeenCalledWith(AFTER_ZOOM_VIEWPORT);
      });
      expect(mockGetViewport).toHaveBeenCalled();
    }
  );
});
