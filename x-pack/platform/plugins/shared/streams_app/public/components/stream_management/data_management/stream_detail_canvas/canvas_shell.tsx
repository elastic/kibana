/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React, { useCallback, useMemo } from 'react';
import { css } from '@emotion/react';
import { EuiPanel, useEuiTheme } from '@elastic/eui';
import type { UseEuiTheme } from '@elastic/eui';
import {
  Background,
  ConnectionLineType,
  NodeChangeset,
  ReactFlow,
  ReactFlowProvider,
  SelectionMode,
  type CoordinateExtent,
  type Edge,
  type EdgeTypes,
  type FinalConnectionState,
  type HandleType,
  type IsValidConnection,
  type Node,
  type NodeMouseHandler,
  type SelectionChange,
  type NodeTypes,
  type OnConnect,
  type OnConnectEnd,
  type OnConnectStart,
  type OnEdgesChange,
  type OnNodeDrag,
  type OnNodesChange,
  type OnNodesDelete,
  type OnReconnect,
} from '@xyflow/react';
import '@xyflow/react/dist/style.css';
import {
  FIT_VIEW_PADDING,
  GRID_SIZE,
  MAX_ZOOM,
  MIN_ZOOM,
  NODE_HEIGHT_ESTIMATE,
  NODE_WIDTH_ESTIMATE,
  PAN_MARGIN,
  SNAP_SIZE,
} from './canvas_constants';
import { CanvasMinimap } from './canvas_minimap';
import { CanvasZoomControls } from './canvas_zoom_controls';
import { canvasEdgeTypes, canvasNodeTypes } from './registry';

// Lines are purely visual connectors that animate on hover — they can't be
// selected or clicked. Module-level so the object/function identity stays stable
// across renders.
const NON_SELECTABLE_EDGE_OPTIONS = { selectable: false };
const FIT_VIEW_OPTIONS = { padding: FIT_VIEW_PADDING } as const;
const noop = () => {};

export const getCanvasContainerStyles = (euiTheme: UseEuiTheme['euiTheme']) => css`
  position: relative;
  // Fill the remaining height of the page section's flex column instead of a
  // fixed viewport calc, so the surface always matches the visible area and the
  // floating controls (toolbar, zoom, minimap) stay put when the window resizes.
  flex: 1 1 auto;
  min-height: 0;
  width: auto;
  margin-inline: ${euiTheme.size.m};
  margin-bottom: ${euiTheme.size.m};
  background: ${euiTheme.colors.backgroundBaseSubdued};

  // Communicate pannable space: open hand at rest, grabbing while dragging.
  .react-flow__pane {
    cursor: grab;
  }
  .react-flow__pane.dragging {
    cursor: grabbing;
  }

  // Connection handles (the dots at each end of an edge) share the resting edge
  // color so the source -> destination connector reads as one continuous line.
  .react-flow__handle {
    background: ${euiTheme.colors.borderBaseProminent};
    border-color: ${euiTheme.colors.borderBaseProminent};
  }

  // Configured unit nodes and processing nodes: an open circle at each side.
  .react-flow__handle.streamsNodeHandle {
    width: 16px;
    height: 16px;
    background: ${euiTheme.colors.backgroundBasePlain};
    border: ${euiTheme.border.width.thin} solid ${euiTheme.colors.borderBaseProminent};
    display: flex;
    align-items: center;
    justify-content: center;
    color: ${euiTheme.colors.textParagraph};
    font-size: 14px;
    line-height: 1;
  }

  // A plus while hovering a handle you can drag from, and a blue ring around
  // every handle that can receive the line.
  .react-flow__handle.streamsConnectionHandle.connectablestart.connectionindicator:hover::after {
    content: '+';
  }

  .react-flow__handle.streamsConnectionHandle.streamsConnectionTarget,
  .react-flow__handle.streamsConnectionHandle.valid {
    z-index: 1;
    background: ${euiTheme.colors.backgroundBasePlain};
    border: ${euiTheme.border.width.thick} solid ${euiTheme.colors.primary};
    box-shadow: 0 0 0 ${euiTheme.size.xs} ${euiTheme.colors.backgroundLightPrimary};
  }

  .react-flow__handle.streamsConnectionHandle.valid {
    box-shadow: 0 0 0 ${euiTheme.size.s} ${euiTheme.colors.backgroundLightPrimary};
  }

  .react-flow__handle.streamsConnectionHandle.valid::after {
    content: none;
  }

  // Unit connections can be pulled off a node. The grab cursor covers the line,
  // and the invisible updater circles sit on the line just outside each handle.
  .react-flow__edge.streamsUnitConnection {
    cursor: grab;
  }
  .react-flow__edge.streamsUnitConnection.updating {
    cursor: grabbing;
  }

  .react-flow__edges {
    z-index: 1;
  }
  .react-flow__nodes {
    z-index: 3;
  }
  .react-flow__edgelabel-renderer {
    z-index: 2;
  }
`;

/**
 * Bounds panning to the graph's footprint plus a comfortable margin so people
 * can move a little past the content but never drift into infinite empty space.
 * Uses each node's measured DOM size when React Flow has it, falling back to a
 * rough estimate on the first render.
 */
const getTranslateExtent = (nodes: Node[]): CoordinateExtent | undefined => {
  const visibleNodes = nodes.filter((node) => !node.hidden);
  if (visibleNodes.length === 0) {
    return undefined;
  }

  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;

  for (const node of visibleNodes) {
    const width = node.measured?.width ?? NODE_WIDTH_ESTIMATE;
    const height = node.measured?.height ?? NODE_HEIGHT_ESTIMATE;
    minX = Math.min(minX, node.position.x);
    minY = Math.min(minY, node.position.y);
    maxX = Math.max(maxX, node.position.x + width);
    maxY = Math.max(maxY, node.position.y + height);
  }

  return [
    [minX - PAN_MARGIN, minY - PAN_MARGIN],
    [maxX + PAN_MARGIN, maxY + PAN_MARGIN],
  ];
};

interface CanvasShellProps<NodeType extends Node, EdgeType extends Edge> {
  nodes: NodeType[];
  edges: EdgeType[];
  nodeTypes?: NodeTypes;
  edgeTypes?: EdgeTypes;
  onNodesChange?: OnNodesChange<NodeType>;
  onEdgesChange?: OnEdgesChange<EdgeType>;
  onNodesDelete?: OnNodesDelete<NodeType>;
  /** Keys that delete the selection. `null` turns deletion off. */
  deleteKeyCode?: string | string[] | null;
  onConnect?: OnConnect;
  onConnectStart?: OnConnectStart;
  onConnectEnd?: OnConnectEnd;
  onReconnect?: OnReconnect<EdgeType>;
  onReconnectStart?: (event: React.MouseEvent, edge: EdgeType, handleType: HandleType) => void;
  onReconnectEnd?: (
    event: MouseEvent | TouchEvent,
    edge: EdgeType,
    handleType: HandleType,
    connectionState: FinalConnectionState
  ) => void;
  isValidConnection?: IsValidConnection<EdgeType>;
  connectionLineType?: ConnectionLineType;
  connectionLineStyle?: React.CSSProperties;
  /** How close a dragged line must be to a handle before it snaps. */
  connectionRadius?: number;
  /** How close a pointer must be to an edge end to pull that line off. */
  reconnectRadius?: number;
  edgesReconnectable?: boolean;
  onNodeClick?: NodeMouseHandler<NodeType>;
  onNodeContextMenu?: NodeMouseHandler<NodeType>;
  onNodeMouseEnter?: NodeMouseHandler<NodeType>;
  onNodeMouseLeave?: NodeMouseHandler<NodeType>;
  onNodeDragStart?: OnNodeDrag<NodeType>;
  onPaneContextMenu?: (event: MouseEvent | React.MouseEvent) => void;
  /**
   * Right-click on the multi-selection overlay. React Flow fires this instead of
   * `onNodeContextMenu` once more than one node is selected.
   */
  onSelectionContextMenu?: (event: React.MouseEvent, nodes: NodeType[]) => void;
  nodesDraggable?: boolean;
  nodesConnectable?: boolean;
  elementsSelectable?: boolean;
  /** Whether nodes are keyboard-focusable (Tab). Defaults to `true`. */
  nodesFocusable?: boolean;
  /** Whether edges are keyboard-focusable (Tab). Defaults to `false` (edges are non-actionable). */
  edgesFocusable?: boolean;
  /** Disables the zoom and fit-to-screen buttons, e.g. while the canvas saves. */
  zoomControlsDisabled?: boolean;
  /** Accessible name for the interactive canvas region. */
  ariaLabel?: string;
  /** Id of an element describing the canvas keyboard controls. */
  ariaDescribedById?: string;
  /** Overlay slot rendered above the canvas (e.g. context menu, toolbar, flyout). */
  children?: React.ReactNode;
}

/**
 * Shared canvas shell owning the React Flow provider, container, common viewport
 * configuration (zoom bounds, trackpad panning, dotted grid), and the custom
 * zoom/fit controls. Every canvas renders through this so the control chrome and
 * look-and-feel stay consistent.
 */
export function CanvasShell<NodeType extends Node = Node, EdgeType extends Edge = Edge>({
  nodes,
  edges,
  nodeTypes = canvasNodeTypes,
  edgeTypes = canvasEdgeTypes,
  onNodesChange,
  onEdgesChange,
  onNodesDelete,
  deleteKeyCode,
  onConnect,
  onConnectStart,
  onConnectEnd,
  onReconnect,
  onReconnectStart,
  onReconnectEnd,
  isValidConnection,
  connectionLineType = ConnectionLineType.SmoothStep,
  connectionLineStyle,
  connectionRadius = 24,
  reconnectRadius = 6,
  edgesReconnectable = false,
  onNodeClick,
  onNodeContextMenu,
  onNodeMouseEnter,
  onNodeMouseLeave,
  onNodeDragStart,
  onPaneContextMenu,
  onSelectionContextMenu,
  nodesDraggable,
  nodesConnectable = false,
  elementsSelectable,
  nodesFocusable = true,
  edgesFocusable = false,
  zoomControlsDisabled = false,
  ariaLabel,
  ariaDescribedById,
  children,
}: CanvasShellProps<NodeType, EdgeType>) {
  const { euiTheme } = useEuiTheme();

  const translateExtent = useMemo(() => getTranslateExtent(nodes), [nodes]);

  // Tabbing focuses a node's DOM wrapper, or a focusable element inside a node
  // such as a tooltip anchor. Mirror that focus into React Flow's selection so the
  // focused node shows the standard selection styling without an extra Enter press,
  // and Enter acts on the node that holds the focus. Selection flows through `onNodesChange` (the same channel
  // React Flow uses) so it works while nodes are controlled by the parent.
  const handleFocus = useCallback(
    (event: React.FocusEvent<HTMLDivElement>) => {
      if (!onNodesChange) {
        return;
      }
      const focusedElement = event.target as HTMLElement;
      const focusedNodeId = focusedElement.closest('.react-flow__node')?.getAttribute('data-id');

      if (!focusedNodeId || !focusedElement.matches(':focus-visible')) {
        return;
      }

      const nodeChanges = nodes
        .filter((node) => node.selected !== (node.id === focusedNodeId))
        .map<SelectionChange>((node) => ({
          id: node.id,
          type: 'select',
          selected: node.id === focusedNodeId,
        }));

      if (nodeChanges.length > 0) {
        onNodesChange(new NodeChangeset<NodeType>(nodeChanges));
      }
    },
    [nodes, onNodesChange]
  );

  return (
    <ReactFlowProvider>
      <EuiPanel
        hasShadow={false}
        hasBorder={false}
        paddingSize="none"
        css={getCanvasContainerStyles(euiTheme)}
        data-test-subj="streamsCanvasTab"
        role="application"
        aria-label={ariaLabel}
        aria-describedby={ariaDescribedById}
        onFocus={handleFocus}
      >
        <ReactFlow<NodeType, EdgeType>
          forceColorMode="light"
          nodes={nodes}
          edges={edges}
          nodeTypes={nodeTypes}
          edgeTypes={edgeTypes}
          onNodesChange={onNodesChange}
          onEdgesChange={onEdgesChange}
          onNodesDelete={onNodesDelete}
          deleteKeyCode={deleteKeyCode}
          onConnect={onConnect}
          onConnectStart={onConnectStart}
          onConnectEnd={onConnectEnd}
          onReconnect={onReconnect}
          onReconnectStart={onReconnectStart}
          onReconnectEnd={onReconnectEnd}
          isValidConnection={isValidConnection}
          connectionLineType={connectionLineType}
          connectionLineStyle={connectionLineStyle}
          connectionRadius={connectionRadius}
          reconnectRadius={reconnectRadius}
          edgesReconnectable={edgesReconnectable}
          connectOnClick={false}
          onEdgeClick={noop}
          onNodeClick={onNodeClick}
          onNodeContextMenu={onNodeContextMenu}
          onNodeMouseEnter={onNodeMouseEnter}
          onNodeMouseLeave={onNodeMouseLeave}
          onNodeDragStart={onNodeDragStart}
          onPaneContextMenu={onPaneContextMenu}
          onSelectionContextMenu={onSelectionContextMenu}
          nodesDraggable={nodesDraggable}
          nodesConnectable={nodesConnectable}
          elementsSelectable={elementsSelectable}
          nodesFocusable={nodesFocusable}
          edgesFocusable={edgesFocusable}
          defaultEdgeOptions={NON_SELECTABLE_EDGE_OPTIONS}
          fitView
          fitViewOptions={FIT_VIEW_OPTIONS}
          minZoom={MIN_ZOOM}
          maxZoom={MAX_ZOOM}
          translateExtent={translateExtent}
          panOnScroll
          zoomOnScroll={false}
          zoomOnPinch
          selectionKeyCode="Shift"
          multiSelectionKeyCode="Shift"
          selectionMode={SelectionMode.Partial}
          snapToGrid
          snapGrid={[SNAP_SIZE, SNAP_SIZE]}
          proOptions={{ hideAttribution: true }}
        >
          <Background gap={GRID_SIZE} color={euiTheme.colors.borderBasePlain} />
          <CanvasZoomControls isDisabled={zoomControlsDisabled} />
          <CanvasMinimap />
        </ReactFlow>
        {children}
      </EuiPanel>
    </ReactFlowProvider>
  );
}
