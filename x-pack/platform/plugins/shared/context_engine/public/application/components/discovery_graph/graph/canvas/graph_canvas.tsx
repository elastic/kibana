/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import {
  COLOR_MODES_STANDARD,
  EuiButtonIcon,
  EuiFlexGroup,
  EuiProgress,
  EuiToolTip,
  useEuiTheme,
  type IconType,
} from '@elastic/eui';
import { i18n } from '@kbn/i18n';
import {
  Panel,
  ReactFlow,
  useReactFlow,
  type Edge,
  type OnMove,
  type Viewport,
} from '@xyflow/react';
// React Flow requires its base stylesheet for the pan/zoom viewport.
import '@xyflow/react/dist/style.css';
import React, { useCallback, useMemo } from 'react';
import { INITIAL_VIEWPORT, MAX_ZOOM, MIN_ZOOM, ZOOM_STEP_DURATION_MS } from '../../constants';
import type { DiscoveryFocus, RenderedNode } from '../../types';
import { LEVELS } from '../levels';
import { DiscoveryGraphFrame } from './discovery_graph_frame';
import { CircleNode } from './shapes/circle_node';
import { DiamondNode } from './shapes/diamond_node';
import { DotNode } from './shapes/dot_node';
import { toFlowNode, type DiscoveryFlowNode } from './to_flow_node';
import { useCanvasColors } from './use_canvas_colors';
import { useIsAtHome } from './use_is_at_home';
import { useZoomCssVariable } from './use_zoom_css_variable';

const NODE_TYPES = { circle: CircleNode, diamond: DiamondNode, dot: DotNode };
const GRID_GAP_PX = 20;
const NO_EDGES: Edge[] = [];
const ZOOM_OPTIONS = { duration: ZOOM_STEP_DURATION_MS };

const zoomInLabel = i18n.translate('xpack.contextEngine.discoveryGraph.zoomInLabel', {
  defaultMessage: 'Zoom in',
});
const zoomOutLabel = i18n.translate('xpack.contextEngine.discoveryGraph.zoomOutLabel', {
  defaultMessage: 'Zoom out',
});
const goUpLabel = i18n.translate('xpack.contextEngine.discoveryGraph.goUpLabel', {
  defaultMessage: 'Back one level',
});
const homeLabel = i18n.translate('xpack.contextEngine.discoveryGraph.homeLabel', {
  defaultMessage: 'Reset view',
});
const canvasAriaLabel = i18n.translate('xpack.contextEngine.discoveryGraph.canvasAriaLabel', {
  defaultMessage: 'Discovery graph. Select a group or type to zoom in.',
});

interface ControlButtonProps {
  label: string;
  iconType: IconType;
  onClick: () => void;
  isDisabled?: boolean;
  'data-test-subj': string;
}

const ControlButton = ({ label, ...props }: ControlButtonProps): React.ReactElement => (
  <EuiToolTip content={label} disableScreenReaderOutput>
    <EuiButtonIcon display="base" size="s" aria-label={label} {...props} />
  </EuiToolTip>
);

export interface DiscoveryGraphCanvasProps {
  renderedNodes: readonly RenderedNode[];
  isLoading: boolean;
  /** Whether a node is focused, so there is a level to go back to. */
  canFocusUp: boolean;
  onFocusChange: (focus: DiscoveryFocus) => void;
  /** Zooms out one level. */
  onFocusUp: () => void;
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
  isLoading,
  canFocusUp,
  onFocusChange,
  onFocusUp,
  onUserMove,
  breadcrumbs,
  notices,
}: DiscoveryGraphCanvasProps): React.ReactElement => {
  const { colorMode } = useEuiTheme();
  const { zoomIn, zoomOut, getViewport } = useReactFlow();
  const isAtHome = useIsAtHome();
  const zoomCssVariableRef = useZoomCssVariable();
  const canvasColors = useCanvasColors();

  // User gestures carry an event; programmatic camera flights (fitView, setViewport) don't.
  const handleMove = useCallback<OnMove>(
    (event, viewport) => {
      if (event !== null) {
        onUserMove(viewport);
      }
    },
    [onUserMove]
  );

  // Button zooms are programmatic, so they report the viewport once the animation ends.
  const reportViewport = () => onUserMove(getViewport());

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

  // Zoom into a clicked node; containers (already on the focus path) and KIs do nothing.
  const handleNodeClick = useCallback(
    (_event: React.MouseEvent, { id, data }: DiscoveryFlowNode) => {
      if (LEVELS[data.level].isFocusable && !data.isContainer) {
        onFocusChange(id);
      }
    },
    [onFocusChange]
  );

  const reactFlowColorMode = colorMode === COLOR_MODES_STANDARD.dark ? 'dark' : 'light';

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
        edges={NO_EDGES}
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
        onPaneClick={handlePaneClick}
        onMove={handleMove}
        proOptions={{ hideAttribution: true }}
        // A static grid, unlike React Flow's `Background`, whose dots shrink out of sight when zoomed out.
        css={{
          '--xy-background-color': canvasColors.background,
          backgroundImage: `radial-gradient(${canvasColors.grid} 1px, transparent 1px)`,
          backgroundSize: `${GRID_GAP_PX}px ${GRID_GAP_PX}px`,
        }}
      >
        <Panel position="top-left">{breadcrumbs}</Panel>
        <Panel position="top-center">{notices}</Panel>
        <Panel position="bottom-right">
          <EuiFlexGroup direction="column" gutterSize="xs" responsive={false}>
            <ControlButton
              iconType="magnifyPlus"
              label={zoomInLabel}
              onClick={() => zoomIn(ZOOM_OPTIONS).then(reportViewport)}
              data-test-subj="contextDiscoveryGraphZoomIn"
            />
            <ControlButton
              iconType="magnifyMinus"
              label={zoomOutLabel}
              onClick={() => zoomOut(ZOOM_OPTIONS).then(reportViewport)}
              data-test-subj="contextDiscoveryGraphZoomOut"
            />
            <ControlButton
              iconType="undo"
              label={goUpLabel}
              isDisabled={!canFocusUp}
              onClick={onFocusUp}
              data-test-subj="contextDiscoveryGraphGoUp"
            />
            <ControlButton
              iconType="home"
              label={homeLabel}
              isDisabled={isAtHome}
              onClick={() => onFocusChange(undefined)}
              data-test-subj="contextDiscoveryGraphHome"
            />
          </EuiFlexGroup>
        </Panel>
      </ReactFlow>
    </DiscoveryGraphFrame>
  );
};
