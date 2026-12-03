/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { COLOR_MODES_STANDARD, EuiProgress, useEuiTheme } from '@elastic/eui';
import { css } from '@emotion/react';
import { Controls, ReactFlow, type Edge } from '@xyflow/react';
// React Flow requires its base stylesheet for the pan/zoom viewport.
import '@xyflow/react/dist/style.css';
import React, { useCallback, useMemo } from 'react';
import {
  CANVAS_HEIGHT_OFFSET_PX,
  CANVAS_MIN_HEIGHT_PX,
  MAX_ZOOM,
  MIN_ZOOM,
  TRANSLATE_EXTENT,
} from '../../constants';
import type { DiscoveryFocus, RenderedNode } from '../../types';
import { CircleNode } from './circle_node';
import { DotNode } from './dot_node';
import { toFlowNode } from './to_flow_node';
import { FIT_VIEW_OPTIONS } from './use_camera';

const NODE_TYPES = { circle: CircleNode, dot: DotNode };
const NO_EDGES: Edge[] = [];
const INITIAL_FIT_VIEW_OPTIONS = { ...FIT_VIEW_OPTIONS, duration: 0 };

const canvasContainerCss = css({
  position: 'relative',
  width: '100%',
  height: `calc(100vh - ${CANVAS_HEIGHT_OFFSET_PX}px)`,
  minHeight: CANVAS_MIN_HEIGHT_PX,
});

export interface DiscoveryGraphCanvasProps {
  renderedNodes: readonly RenderedNode[];
  isLoading: boolean;
  onFocusChange: (focus: DiscoveryFocus) => void;
  onFocusReset: () => void;
  /** Zooms out one level. */
  onFocusUp: () => void;
}

export const DiscoveryGraphCanvas = ({
  renderedNodes,
  isLoading,
  onFocusChange,
  onFocusReset,
  onFocusUp,
}: DiscoveryGraphCanvasProps): React.ReactElement => {
  const { colorMode } = useEuiTheme();

  const handlePaneClick = useCallback(
    (event: React.MouseEvent) => {
      // Clicks on a circle bubble up to the pane; only clicks on empty space go up a level.
      if (event.target === event.currentTarget) {
        onFocusUp();
      }
    },
    [onFocusUp]
  );

  const onActivate = useCallback(
    (id: string) => {
      onFocusChange(id);
    },
    [onFocusChange]
  );

  const flowNodes = useMemo(
    () => renderedNodes.map((renderedNode) => toFlowNode(renderedNode, onActivate)),
    [onActivate, renderedNodes]
  );

  const reactFlowColorMode = colorMode === COLOR_MODES_STANDARD.dark ? 'dark' : 'light';

  return (
    <div css={canvasContainerCss} data-test-subj="contextDiscoveryGraphCanvas">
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
        colorMode={reactFlowColorMode}
        fitView
        fitViewOptions={INITIAL_FIT_VIEW_OPTIONS}
        minZoom={MIN_ZOOM}
        maxZoom={MAX_ZOOM}
        translateExtent={TRANSLATE_EXTENT}
        nodesDraggable={false}
        nodesConnectable={false}
        nodesFocusable={false}
        elementsSelectable={false}
        onPaneClick={handlePaneClick}
        proOptions={{ hideAttribution: true }}
      >
        <Controls
          showInteractive={false}
          fitViewOptions={FIT_VIEW_OPTIONS}
          onFitView={onFocusReset}
        />
      </ReactFlow>
    </div>
  );
};
