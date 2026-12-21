/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { COLOR_MODES_STANDARD, EuiProgress, useEuiTheme } from '@elastic/eui';
import { i18n } from '@kbn/i18n';
import { ConnectionMode, Panel, ReactFlow, type OnMove, type Viewport } from '@xyflow/react';
// React Flow requires its base stylesheet for the pan/zoom viewport.
import '@xyflow/react/dist/style.css';
import React, { useCallback, useMemo, useState } from 'react';
import { INITIAL_VIEWPORT, MAX_ZOOM, MIN_ZOOM } from '../../constants';
import type {
  DiscoveryEdge,
  DiscoveryEdgeDestination,
  DiscoveryFocus,
  RenderedNode,
} from '../../types';
import { GRID_GAP_PX } from './canvas_constants';
import { DiscoveryEdgeMenu } from './edges/discovery_edge_menu';
import { KiEdgeLabels } from './edges/ki_edge_labels';
import { useFlowEdges, type EdgeMenuState } from './edges/use_flow_edges';
import { LEVELS } from '../levels';
import { DiscoveryGraphControls } from './discovery_graph_controls';
import { DiscoveryGraphFrame } from './discovery_graph_frame';
import { DiscoveryGraphLegend } from './discovery_graph_legend';
import { useHoverCardFlowHandlers } from './hover_card/hover_card_context';
import { DotNode } from './shapes/dot_node';
import { ShapeNode } from './shapes/shape_node';
import { toFlowNode, type DiscoveryFlowNode } from './to_flow_node';
import { useCanvasColors } from './use_canvas_colors';
import { useZoomCssVariable } from './use_zoom_css_variable';

const NODE_TYPES = { circle: ShapeNode, diamond: ShapeNode, dot: DotNode };

const canvasAriaLabel = i18n.translate('xpack.contextEngine.discoveryGraph.canvasAriaLabel', {
  defaultMessage: 'Discovery graph. Select a group or type to zoom in.',
});

export interface DiscoveryGraphCanvasProps {
  renderedNodes: readonly RenderedNode[];
  /** Reference edges from the selected KI. */
  edges: readonly DiscoveryEdge[];
  isLoading: boolean;
  /** Whether a node is focused, so there is a level to go back to. */
  canFocusUp: boolean;
  onFocusChange: (focus: DiscoveryFocus) => void;
  /** Selects a KI dot on the canvas. */
  onKiSelect: (kiNodeId: string) => void;
  /** Clears the selected KI. */
  onKiDeselect: () => void;
  /** Zooms out one level. */
  onFocusUp: () => void;
  /** Navigates to a KI chosen from a reference edge. */
  onEdgeNavigate: (destination: DiscoveryEdgeDestination) => void;
  /** Whether the connections list was capped by the API. */
  areConnectionsTruncated: boolean;
  /**
   * Called with the new viewport when the user pans or zooms, and once when a zoom button
   * animation ends. Not called for other programmatic camera flights.
   */
  onUserMove: (viewport: Viewport) => void;
  /** Floats at the top left of the canvas. */
  breadcrumbs?: React.ReactNode;
  /** Floats at the top center of the canvas, so showing or hiding it never shifts the layout. */
  notices?: React.ReactNode;
}

export const DiscoveryGraphCanvas = ({
  renderedNodes,
  edges,
  isLoading,
  canFocusUp,
  onFocusChange,
  onKiSelect,
  onKiDeselect,
  onFocusUp,
  onEdgeNavigate,
  areConnectionsTruncated,
  onUserMove,
  breadcrumbs,
  notices,
}: DiscoveryGraphCanvasProps): React.ReactElement => {
  const { colorMode } = useEuiTheme();
  const zoomCssVariableRef = useZoomCssVariable();
  const canvasColors = useCanvasColors();
  const [edgeMenu, setEdgeMenu] = useState<EdgeMenuState | undefined>();
  const { flowEdges, hoveredEdgeId, onEdgeClick, onEdgeMouseEnter, onEdgeMouseLeave } =
    useFlowEdges({ edges, onEdgeNavigate, onEdgeMenuOpen: setEdgeMenu });

  // User gestures carry an event; programmatic camera flights (fitView, setViewport) don't.
  const handleMove = useCallback<OnMove>(
    (event, viewport) => {
      if (event !== null) {
        onUserMove(viewport);
      }
    },
    [onUserMove]
  );

  const handleHome = useCallback(() => onFocusChange(undefined), [onFocusChange]);

  const handlePaneClick = useCallback(
    (event: React.MouseEvent) => {
      // Clicks on a node bubble up to the pane; only clicks on empty space go up a level.
      if (event.target === event.currentTarget) {
        onFocusUp();
      }
    },
    [onFocusUp]
  );

  const flowNodes = useMemo(() => renderedNodes.map((node) => toFlowNode(node)), [renderedNodes]);

  const closeEdgeMenu = useCallback(() => {
    setEdgeMenu(undefined);
  }, []);

  const handleEdgeMenuSelect = useCallback(
    (destination: DiscoveryEdgeDestination) => {
      onEdgeNavigate(destination);
      closeEdgeMenu();
    },
    [onEdgeNavigate, closeEdgeMenu]
  );

  const openEdge =
    edgeMenu === undefined ? undefined : edges.find(({ id }) => id === edgeMenu.edgeId);

  const handleNodeClick = useCallback(
    (_event: React.MouseEvent, { id, data }: DiscoveryFlowNode) => {
      if (data.level === 'ki') {
        onKiSelect(id);
        return;
      }
      // The focused container sits behind its children, so clicking it clears the KI selection.
      if (data.isContainer) {
        onKiDeselect();
        return;
      }
      if (LEVELS[data.level].isFocusable) {
        onFocusChange(id);
      }
    },
    [onFocusChange, onKiDeselect, onKiSelect]
  );

  const reactFlowColorMode = colorMode === COLOR_MODES_STANDARD.dark ? 'dark' : 'light';
  const { onNodeMouseEnter, onNodeMouseLeave } = useHoverCardFlowHandlers();

  return (
    <DiscoveryGraphFrame
      data-test-subj="contextDiscoveryGraphCanvas"
      role="group"
      aria-label={canvasAriaLabel}
    >
      {isLoading ? (
        <EuiProgress
          size="xs"
          color="primary"
          position="absolute"
          data-test-subj="contextDiscoveryGraphKiLoading"
        />
      ) : null}
      <ReactFlow
        ref={zoomCssVariableRef}
        nodes={flowNodes}
        edges={flowEdges}
        edgesFocusable={false}
        onEdgeClick={onEdgeClick}
        onEdgeMouseEnter={onEdgeMouseEnter}
        onEdgeMouseLeave={onEdgeMouseLeave}
        // Lets the single anchor handle of each node serve as both ends of an edge.
        connectionMode={ConnectionMode.Loose}
        nodeTypes={NODE_TYPES}
        colorMode={reactFlowColorMode}
        defaultViewport={INITIAL_VIEWPORT}
        minZoom={MIN_ZOOM}
        maxZoom={MAX_ZOOM}
        nodesDraggable={false}
        nodesConnectable={false}
        nodesFocusable={false}
        onlyRenderVisibleElements
        elementsSelectable={false}
        // `selected` only marks the focused node; elevating it would cover its children.
        elevateNodesOnSelect={false}
        onNodeClick={handleNodeClick}
        onNodeMouseEnter={onNodeMouseEnter}
        onNodeMouseLeave={onNodeMouseLeave}
        onPaneClick={handlePaneClick}
        onMove={handleMove}
        onMoveStart={closeEdgeMenu}
        proOptions={{ hideAttribution: true }}
        // A static grid, unlike React Flow's `Background`, whose dots shrink out of sight when zoomed out.
        css={{
          '--xy-background-color': canvasColors.background,
          backgroundImage: `radial-gradient(${canvasColors.grid} 1px, transparent 1px)`,
          backgroundSize: `${GRID_GAP_PX}px ${GRID_GAP_PX}px`,
        }}
      >
        <KiEdgeLabels edges={edges} renderedNodes={renderedNodes} hoveredEdgeId={hoveredEdgeId} />
        <Panel position="top-left">{breadcrumbs}</Panel>
        <Panel position="top-center">{notices}</Panel>
        <Panel position="top-right">
          <DiscoveryGraphLegend />
        </Panel>
        <Panel position="bottom-left">
          <DiscoveryGraphControls
            canFocusUp={canFocusUp}
            onFocusUp={onFocusUp}
            onHome={handleHome}
            onUserMove={onUserMove}
          />
        </Panel>
      </ReactFlow>
      {openEdge !== undefined && edgeMenu !== undefined ? (
        <DiscoveryEdgeMenu
          links={openEdge.links}
          anchor={{ x: edgeMenu.x, y: edgeMenu.y }}
          isTruncated={areConnectionsTruncated}
          onSelect={handleEdgeMenuSelect}
          onClose={closeEdgeMenu}
        />
      ) : null}
    </DiscoveryGraphFrame>
  );
};
