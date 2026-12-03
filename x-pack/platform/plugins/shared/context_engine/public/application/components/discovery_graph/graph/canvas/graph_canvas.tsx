/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { COLOR_MODES_STANDARD, EuiProgress, useEuiTheme } from '@elastic/eui';
import { css } from '@emotion/react';
import {
  Controls,
  ReactFlow,
  useStoreApi,
  ViewportPortal,
  type Edge,
  type Node,
  type Viewport,
} from '@xyflow/react';
// React Flow requires its base stylesheet for the pan/zoom viewport.
import '@xyflow/react/dist/style.css';
import React, { useCallback } from 'react';
import useLatest from 'react-use/lib/useLatest';
import {
  CANVAS_HEIGHT_OFFSET_PX,
  CANVAS_MIN_HEIGHT_PX,
  MAX_ZOOM,
  MIN_ZOOM,
  TRANSLATE_EXTENT,
} from '../../constants';
import type {
  DiscoveryFocus,
  DiscoveryLayout,
  DiscoveryNode,
  DiscoveryVisibility,
  RenderedNode,
} from '../../types';
import { computeFocus } from '../focus/compute_focus';
import { focusEqual, getFocusPath, getParentFocus, ROOT_FOCUS } from '../focus/focus';
import { LEVELS } from '../levels';
import type { DiscoveryCamera } from './use_camera';
import { DiscoveryGraphSvg } from './graph_svg';

// React Flow is only the pan/zoom viewport; graph geometry is drawn in the SVG overlay.
const NO_NODES: Node[] = [];
const NO_EDGES: Edge[] = [];

const canvasContainerCss = css({
  position: 'relative', // anchors the loading progress bar to this box
  width: '100%',
  // React Flow needs an explicit height to measure the viewport.
  height: `calc(100vh - ${CANVAS_HEIGHT_OFFSET_PX}px)`,
  minHeight: CANVAS_MIN_HEIGHT_PX,
});

export interface DiscoveryGraphCanvasProps {
  layout: DiscoveryLayout;
  focus: DiscoveryFocus;
  renderedNodes: readonly RenderedNode[];
  isLoading: boolean;
  camera: DiscoveryCamera;
  onFocusChange: (focus: DiscoveryFocus) => void;
}

export const DiscoveryGraphCanvas = ({
  layout,
  focus,
  renderedNodes,
  isLoading,
  camera,
  onFocusChange,
}: DiscoveryGraphCanvasProps): React.ReactElement => {
  const { colorMode } = useEuiTheme();
  const store = useStoreApi();
  const focusLatest = useLatest(focus);
  const onFocusChangeLatest = useLatest(onFocusChange);

  const computeFromViewport = useCallback(
    (viewport: Viewport): DiscoveryFocus => {
      const { width, height } = store.getState();
      if (width <= 0 || height <= 0) {
        return focusLatest.current;
      }
      return computeFocus({
        layout,
        previous: focusLatest.current,
        viewport,
        width,
        height,
      });
    },
    [focusLatest, layout, store]
  );

  const handleMoveEnd = useCallback(
    (_event: MouseEvent | TouchEvent | null, viewport: Viewport) => {
      // One-way flow: camera moves the viewport; focus is derived from it on move end.
      const next = computeFromViewport(viewport);
      if (!focusEqual(focusLatest.current, next)) {
        onFocusChangeLatest.current(next);
      }
    },
    [computeFromViewport, focusLatest, onFocusChangeLatest]
  );

  const handlePaneClick = useCallback(() => {
    camera.flyToFocus(getParentFocus(focusLatest.current));
  }, [camera, focusLatest]);

  const handleNodeClick = useCallback(
    (node: DiscoveryNode, visibility: DiscoveryVisibility) => {
      if (visibility === 'hidden' || visibility === 'dimmed') {
        return;
      }
      if (visibility === 'container') {
        camera.flyToFocus(getParentFocus(focusLatest.current));
        return;
      }
      if (LEVELS[node.level].isFocusable) {
        camera.flyToFocus(getFocusPath(layout, node.id));
      }
    },
    [camera, focusLatest, layout]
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
        nodes={NO_NODES}
        edges={NO_EDGES}
        colorMode={reactFlowColorMode}
        onInit={() => {
          camera.flyToFocus(ROOT_FOCUS, { duration: 0 });
        }}
        onPaneClick={handlePaneClick}
        onMoveEnd={handleMoveEnd}
        minZoom={MIN_ZOOM}
        maxZoom={MAX_ZOOM}
        nodesDraggable={false}
        nodesConnectable={false}
        elementsSelectable={false}
        translateExtent={TRANSLATE_EXTENT}
        proOptions={{ hideAttribution: true }}
      >
        <ViewportPortal>
          <DiscoveryGraphSvg renderedNodes={renderedNodes} onNodeClick={handleNodeClick} />
        </ViewportPortal>
        <Controls
          showInteractive={false}
          onFitView={() => {
            camera.flyToFocus(ROOT_FOCUS);
          }}
        />
      </ReactFlow>
    </div>
  );
};
