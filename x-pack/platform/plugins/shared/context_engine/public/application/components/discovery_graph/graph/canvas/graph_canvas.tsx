/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { EuiButtonIcon, EuiFlexGroup, EuiProgress, EuiToolTip, type IconType } from '@elastic/eui';
import { i18n } from '@kbn/i18n';
import {
  Background,
  BackgroundVariant,
  Panel,
  ReactFlow,
  useReactFlow,
  type Edge,
} from '@xyflow/react';
// React Flow requires its base stylesheet for the pan/zoom viewport.
import '@xyflow/react/dist/style.css';
import React, { useCallback, useMemo, useState } from 'react';
import { INITIAL_VIEWPORT, MAX_ZOOM, MIN_ZOOM, ZOOM_STEP_DURATION_MS } from '../../constants';
import { DiscoveryGraphSettingsFlyout } from '../../settings/discovery_graph_settings_flyout';
import { useResolvedGraphColors } from '../../settings/use_resolved_graph_colors';
import type { DiscoveryFocus, RenderedNode } from '../../types';
import { DiscoveryGraphDebugOverlay } from '../debug/discovery_graph_debug_overlay';
import { LEVELS } from '../levels';
import { CircleNode } from './circle_node';
import { DiscoveryGraphFrame } from './discovery_graph_frame';
import { DotNode } from './dot_node';
import { toFlowNode, type DiscoveryFlowNode } from './to_flow_node';
import { useIsAtHome } from './use_is_at_home';
const NODE_TYPES = { circle: CircleNode, dot: DotNode };
const NO_EDGES: Edge[] = [];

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
const graphSettingsLabel = i18n.translate('xpack.contextEngine.discoveryGraph.graphSettingsLabel', {
  defaultMessage: 'Graph settings',
});
const canvasAriaLabel = i18n.translate('xpack.contextEngine.discoveryGraph.canvasAriaLabel', {
  defaultMessage: 'Discovery graph. Select a circle to zoom in.',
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
  /** Whether a circle is focused, so there is a level to go back to. */
  canFocusUp: boolean;
  onFocusChange: (focus: DiscoveryFocus) => void;
  /** Zooms out one level. */
  onFocusUp: () => void;
  /** Floats at the top center of the canvas, so showing or hiding it never shifts the layout. */
  notices?: React.ReactNode;
}

export const DiscoveryGraphCanvas = ({
  renderedNodes,
  isLoading,
  canFocusUp,
  onFocusChange,
  onFocusUp,
  notices,
}: DiscoveryGraphCanvasProps): React.ReactElement => {
  const { colorMode, canvasBackground, canvasPattern } = useResolvedGraphColors();
  const [isSettingsFlyoutOpen, setIsSettingsFlyoutOpen] = useState(false);
  const { zoomIn, zoomOut } = useReactFlow();
  const isAtHome = useIsAtHome();
  const zoomOptions = { duration: ZOOM_STEP_DURATION_MS };

  const handlePaneClick = useCallback(
    (event: React.MouseEvent) => {
      // Clicks on a circle bubble up to the pane; only clicks on empty space go up a level.
      if (event.target === event.currentTarget) {
        onFocusUp();
      }
    },
    [onFocusUp]
  );

  const flowNodes = useMemo(() => renderedNodes.map((node) => toFlowNode(node)), [renderedNodes]);

  // Zoom into a clicked circle; containers (already on the focus path) and KIs do nothing.
  const handleNodeClick = useCallback(
    (_event: React.MouseEvent, { id, data }: DiscoveryFlowNode) => {
      if (LEVELS[data.level].isFocusable && !data.isContainer) {
        onFocusChange(id);
      }
    },
    [onFocusChange]
  );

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
        nodes={flowNodes}
        edges={NO_EDGES}
        nodeTypes={NODE_TYPES}
        colorMode={colorMode}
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
        proOptions={{ hideAttribution: true }}
      >
        <Background
          variant={BackgroundVariant.Dots}
          bgColor={canvasBackground}
          color={canvasPattern}
        />
        <DiscoveryGraphDebugOverlay renderedNodes={renderedNodes} />
        <Panel position="top-center">{notices}</Panel>
        <Panel position="bottom-right">
          <EuiFlexGroup direction="column" gutterSize="xs" responsive={false}>
            <ControlButton
              iconType="magnifyPlus"
              label={zoomInLabel}
              onClick={() => zoomIn(zoomOptions)}
              data-test-subj="contextDiscoveryGraphZoomIn"
            />
            <ControlButton
              iconType="magnifyMinus"
              label={zoomOutLabel}
              onClick={() => zoomOut(zoomOptions)}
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
            <ControlButton
              iconType="controls"
              label={graphSettingsLabel}
              onClick={() => setIsSettingsFlyoutOpen(true)}
              data-test-subj="contextDiscoveryGraphSettings"
            />
          </EuiFlexGroup>
        </Panel>
      </ReactFlow>
      {isSettingsFlyoutOpen ? (
        <DiscoveryGraphSettingsFlyout onClose={() => setIsSettingsFlyoutOpen(false)} />
      ) : null}
    </DiscoveryGraphFrame>
  );
};
