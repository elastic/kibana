/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { COLOR_MODES_STANDARD, useEuiTheme } from '@elastic/eui';
import { css } from '@emotion/react';
import {
  Controls,
  ReactFlow,
  useOnViewportChange,
  useStoreApi,
  ViewportPortal,
  type Viewport,
} from '@xyflow/react';
import '@xyflow/react/dist/style.css';
import React, { useCallback, useEffect, useRef } from 'react';
import {
  computeReveal,
  discoveryFocusEqual,
  getParentFocus,
} from './compute_reveal';
import { DiscoveryGraphSvg } from './discovery_graph_svg';
import type {
  DiscoveryFocus,
  DiscoveryLayout,
  DiscoveryNode,
  DiscoveryReveal,
  DiscoveryVisibility,
} from './discovery_types';
import { WORLD_SIZE } from './pack_discovery_layout';
import { useDiscoveryCamera } from './use_discovery_camera';

const canvasWrapperCss = css({
  position: 'relative',
  width: '100%',
  height: '100%',
  '--dg-zoom': 1,
});

const translateExtent: [[number, number], [number, number]] = [
  [-WORLD_SIZE * 0.5, -WORLD_SIZE * 0.5],
  [WORLD_SIZE * 1.5, WORLD_SIZE * 1.5],
];

interface RenderedNode {
  node: DiscoveryNode;
  visibility: DiscoveryVisibility;
}

export interface DiscoveryGraphCanvasProps {
  layout: DiscoveryLayout;
  reveal: DiscoveryReveal;
  renderedNodes: ReadonlyArray<RenderedNode>;
  kiNodes: readonly DiscoveryNode[];
  initialFocus: DiscoveryFocus;
  loadingNodeId?: string;
  onRevealChange: (reveal: DiscoveryReveal) => void;
  onRevealSettled: (reveal: DiscoveryReveal) => void;
  onSelectKi: (kiId: string, source: 'click') => void;
}

const revealKiChanged = (prev: DiscoveryReveal, next: DiscoveryReveal): boolean =>
  !discoveryFocusEqual(prev.focus, next.focus) || prev.kiId !== next.kiId;

export const DiscoveryGraphCanvas = ({
  layout,
  reveal,
  renderedNodes,
  kiNodes,
  initialFocus,
  loadingNodeId,
  onRevealChange,
  onRevealSettled,
  onSelectKi,
}: DiscoveryGraphCanvasProps): React.ReactElement => {
  const { colorMode } = useEuiTheme();
  const store = useStoreApi();
  const wrapperRef = useRef<HTMLDivElement>(null);
  const camera = useDiscoveryCamera(layout);
  const initialCameraDoneRef = useRef(false);
  const moveRafRef = useRef<number | undefined>(undefined);

  const revealRef = useRef(reveal);
  revealRef.current = reveal;

  const kiNodesRef = useRef(kiNodes);
  kiNodesRef.current = kiNodes;

  const onRevealChangeRef = useRef(onRevealChange);
  onRevealChangeRef.current = onRevealChange;

  const onRevealSettledRef = useRef(onRevealSettled);
  onRevealSettledRef.current = onRevealSettled;

  useOnViewportChange({
    onChange: ({ zoom }) => {
      wrapperRef.current?.style.setProperty('--dg-zoom', String(zoom));
    },
  });

  useEffect(() => {
    if (initialCameraDoneRef.current) {
      return;
    }
    initialCameraDoneRef.current = true;
    camera.flyToFocus(initialFocus, { duration: 0 });
  }, [camera, initialFocus]);

  const computeFromViewport = useCallback(
    (viewport: Viewport): DiscoveryReveal => {
      const { width, height } = store.getState();
      if (width <= 0 || height <= 0) {
        return revealRef.current;
      }
      return computeReveal({
        layout,
        kiNodes: kiNodesRef.current,
        previous: revealRef.current.focus,
        viewport,
        width,
        height,
      });
    },
    [layout, store]
  );

  const handleMove = useCallback(
    (_event: MouseEvent | TouchEvent | null, viewport: Viewport) => {
      if (_event === null) {
        return;
      }
      if (moveRafRef.current !== undefined) {
        return;
      }
      moveRafRef.current = requestAnimationFrame(() => {
        moveRafRef.current = undefined;
        const next = computeFromViewport(viewport);
        if (revealKiChanged(revealRef.current, next)) {
          onRevealChangeRef.current(next);
        }
      });
    },
    [computeFromViewport]
  );

  const handleMoveEnd = useCallback(
    (_event: MouseEvent | TouchEvent | null, viewport: Viewport) => {
      const next = computeFromViewport(viewport);
      onRevealChangeRef.current(next);
      onRevealSettledRef.current(next);
    },
    [computeFromViewport]
  );

  const handlePaneClick = useCallback(() => {
    camera.flyToFocus(getParentFocus(revealRef.current.focus));
  }, [camera]);

  const handleNodeClick = useCallback(
    (node: DiscoveryNode, visibility: DiscoveryVisibility) => {
      if (visibility === 'hidden' || visibility === 'dimmed' || visibility === 'preview') {
        return;
      }
      if (visibility === 'container') {
        camera.flyToFocus(getParentFocus(revealRef.current.focus));
        return;
      }
      if (node.kind === 'group' || node.kind === 'type') {
        camera.flyToNode(node);
        return;
      }
      if (node.kind === 'ki') {
        onSelectKi(node.id, 'click');
      }
    },
    [camera, onSelectKi]
  );

  const reactFlowColorMode = colorMode === COLOR_MODES_STANDARD.dark ? 'dark' : 'light';

  return (
    <div ref={wrapperRef} css={canvasWrapperCss} data-test-subj="contextDiscoveryGraphCanvas">
      <ReactFlow
        nodes={[]}
        edges={[]}
        colorMode={reactFlowColorMode}
        onPaneClick={handlePaneClick}
        onMove={handleMove}
        onMoveEnd={handleMoveEnd}
        minZoom={0.1}
        maxZoom={40}
        translateExtent={translateExtent}
        proOptions={{ hideAttribution: true }}
      >
        <ViewportPortal>
          <DiscoveryGraphSvg
            renderedNodes={renderedNodes}
            loadingNodeId={loadingNodeId}
            onNodeClick={handleNodeClick}
          />
        </ViewportPortal>
        <Controls
          showInteractive={false}
          onFitView={() => {
            camera.flyToFocus({ level: 'root' });
          }}
        />
      </ReactFlow>
    </div>
  );
};