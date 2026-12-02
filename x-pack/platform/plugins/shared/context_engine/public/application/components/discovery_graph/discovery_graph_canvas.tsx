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
  useStoreApi,
  ViewportPortal,
  type Node,
  type Viewport,
} from '@xyflow/react';
import '@xyflow/react/dist/style.css';
import React, { useCallback, useEffect, useMemo, useRef } from 'react';
import { computeFocus, discoveryFocusEqual, getParentFocus } from './compute_focus';
import { KI_LABEL_FONT_RATIO, KI_LABEL_GAP_BELOW_RATIO } from './discovery_constants';
import { discoveryKiLeafNodeTypes, type DiscoveryKiLeafNodeData } from './discovery_ki_leaf_node';
import { DiscoveryGraphSvg } from './discovery_graph_svg';
import type { DiscoveryFocus, DiscoveryLayout, DiscoveryNode, DiscoveryVisibility } from './discovery_types';
import { WORLD_SIZE } from './pack_discovery_layout';
import { useDiscoveryCamera } from './use_discovery_camera';

const canvasWrapperCss = css({
  position: 'relative',
  width: '100%',
  height: '100%',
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
  focus: DiscoveryFocus;
  renderedNodes: ReadonlyArray<RenderedNode>;
  initialFocus: DiscoveryFocus;
  loadingNodeId?: string;
  onFocusChange: (focus: DiscoveryFocus) => void;
  onSelectKi: (kiId: string) => void;
}

export const DiscoveryGraphCanvas = ({
  layout,
  focus,
  renderedNodes,
  initialFocus,
  loadingNodeId,
  onFocusChange,
  onSelectKi,
}: DiscoveryGraphCanvasProps): React.ReactElement => {
  const { colorMode } = useEuiTheme();
  const store = useStoreApi();
  const camera = useDiscoveryCamera(layout);
  const initialCameraDoneRef = useRef(false);

  const focusRef = useRef(focus);
  focusRef.current = focus;

  const onFocusChangeRef = useRef(onFocusChange);
  onFocusChangeRef.current = onFocusChange;

  const onSelectKiRef = useRef(onSelectKi);
  onSelectKiRef.current = onSelectKi;

  useEffect(() => {
    if (initialCameraDoneRef.current) {
      return;
    }
    initialCameraDoneRef.current = true;
    camera.flyToFocus(initialFocus, { duration: 0 });
  }, [camera, initialFocus]);

  const computeFromViewport = useCallback(
    (viewport: Viewport): DiscoveryFocus => {
      const { width, height } = store.getState();
      if (width <= 0 || height <= 0) {
        return focusRef.current;
      }
      return computeFocus({
        layout,
        previous: focusRef.current,
        viewport,
        width,
        height,
      });
    },
    [layout, store]
  );

  const handleMoveEnd = useCallback(
    (_event: MouseEvent | TouchEvent | null, viewport: Viewport) => {
      const next = computeFromViewport(viewport);
      if (!discoveryFocusEqual(focusRef.current, next)) {
        onFocusChangeRef.current(next);
      }
    },
    [computeFromViewport]
  );

  const handlePaneClick = useCallback(() => {
    camera.flyToFocus(getParentFocus(focusRef.current));
  }, [camera]);

  const handleNodeClick = useCallback(
    (node: DiscoveryNode, visibility: DiscoveryVisibility) => {
      if (visibility === 'hidden' || visibility === 'dimmed') {
        return;
      }
      if (visibility === 'container') {
        camera.flyToFocus(getParentFocus(focusRef.current));
        return;
      }
      if (node.kind === 'group' || node.kind === 'type') {
        camera.flyToNode(node);
      }
    },
    [camera]
  );

  const svgRenderedNodes = useMemo(
    () =>
      renderedNodes.filter(
        (entry): entry is RenderedNode & { node: Extract<DiscoveryNode, { kind: 'group' | 'type' }> } =>
          entry.node.kind === 'group' || entry.node.kind === 'type'
      ),
    [renderedNodes]
  );

  const handleKiClick = useCallback((kiId: string) => {
    onSelectKiRef.current(kiId);
  }, []);

  const flowNodes = useMemo((): Node<DiscoveryKiLeafNodeData>[] => {
    const kiEntries = renderedNodes.filter(
      (entry): entry is RenderedNode & { node: Extract<DiscoveryNode, { kind: 'ki' }> } =>
        entry.node.kind === 'ki' && entry.visibility !== 'hidden'
    );
    return kiEntries.map(({ node, visibility }) => {
      const diameter = node.r * 2;
      const labelFont = node.r * KI_LABEL_FONT_RATIO;
      const shellHeight = diameter + node.r * KI_LABEL_GAP_BELOW_RATIO + labelFont * 1.2;
      return {
        id: node.id,
        type: 'discoveryKiLeaf',
        position: { x: node.cx - node.r, y: node.cy - node.r },
        data: {
          node,
          visibility,
          onKiClick: handleKiClick,
        },
        selectable: false,
        draggable: false,
        style: { width: diameter, height: shellHeight },
      };
    });
  }, [handleKiClick, renderedNodes]);

  const reactFlowColorMode = colorMode === COLOR_MODES_STANDARD.dark ? 'dark' : 'light';

  return (
    <div css={canvasWrapperCss} data-test-subj="contextDiscoveryGraphCanvas">
      <ReactFlow
        nodes={flowNodes}
        edges={[]}
        nodeTypes={discoveryKiLeafNodeTypes}
        colorMode={reactFlowColorMode}
        onPaneClick={handlePaneClick}
        onMoveEnd={handleMoveEnd}
        minZoom={0.1}
        maxZoom={40}
        nodesDraggable={false}
        nodesConnectable={false}
        elementsSelectable={false}
        translateExtent={translateExtent}
        proOptions={{ hideAttribution: true }}
      >
        <ViewportPortal>
          <DiscoveryGraphSvg
            renderedNodes={svgRenderedNodes}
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