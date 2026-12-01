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
  type NodeTypes,
  ReactFlow,
  ReactFlowProvider,
  useReactFlow,
} from '@xyflow/react';
import '@xyflow/react/dist/style.css';
import React, { useCallback, useEffect, useMemo } from 'react';
import { CAMERA_DURATION_MS } from './discovery_constants';
import { getDiscoveryGroupId } from './pack_discovery_layout';
import type {
  DiscoveryCircle,
  DiscoveryFocus,
  DiscoveryGroupId,
  DiscoveryVisibility,
} from './discovery_types';
import {
  DiscoveryBubbleNode,
  type DiscoveryBubbleFlowNode,
  type DiscoveryBubbleNodeData,
} from './discovery_bubble_node';
import { getCircleVisibility, getFocusCircleId } from './get_visible_circles';

const TYPE_ID_PREFIX = 'type:';
const GROUP_ID_PREFIX = 'group:';

const canvasWrapperCss = css({
  position: 'relative',
  width: '100%',
  height: '100%',
});

const NODE_TYPES: NodeTypes = {
  bubble: DiscoveryBubbleNode,
};

const parseGroupFromCircleId = (id: string): DiscoveryGroupId | undefined => {
  if (!id.startsWith(GROUP_ID_PREFIX)) {
    return undefined;
  }
  const group = id.slice(GROUP_ID_PREFIX.length);
  if (group === 'fact' || group === 'entity') {
    return group;
  }
  return undefined;
};

const parseTypeFromCircleId = (id: string): string | undefined => {
  if (!id.startsWith(TYPE_ID_PREFIX)) {
    return undefined;
  }
  const type = id.slice(TYPE_ID_PREFIX.length);
  return type.length > 0 ? type : undefined;
};

const zIndexForKind = (kind: DiscoveryCircle['kind']): number => {
  switch (kind) {
    case 'group':
      return 1;
    case 'type':
      return 2;
    case 'ki':
      return 3;
  }
};

const toFlowNode = (
  circle: DiscoveryCircle,
  focus: DiscoveryFocus,
  onCircleClick: DiscoveryBubbleNodeData['onCircleClick']
): DiscoveryBubbleFlowNode => {
  const diameter = circle.r * 2;
  const visibility = getCircleVisibility(circle, focus);
  const data: DiscoveryBubbleNodeData = {
    circle,
    visibility,
    onCircleClick,
  };

  return {
    id: circle.id,
    type: 'bubble',
    position: { x: circle.cx - circle.r, y: circle.cy - circle.r },
    width: diameter,
    height: diameter,
    zIndex: zIndexForKind(circle.kind),
    data,
  };
};

export interface DiscoveryGraphCanvasProps {
  circles: DiscoveryCircle[];
  focus: DiscoveryFocus;
  onFocusChange: (focus: DiscoveryFocus) => void;
  onSelectKi: (kiCircleId: string) => void;
}

const DiscoveryGraphCanvasFlow = ({
  circles,
  focus,
  onFocusChange,
  onSelectKi,
}: DiscoveryGraphCanvasProps) => {
  const { colorMode } = useEuiTheme();
  const { fitView } = useReactFlow();

  const goUpOneLevel = useCallback(() => {
    if (focus.level === 'type') {
      onFocusChange({ level: 'group', group: focus.group });
      return;
    }
    if (focus.level === 'group') {
      onFocusChange({ level: 'root' });
    }
  }, [focus, onFocusChange]);

  useEffect(() => {
    const focusId = getFocusCircleId(focus);
    const frame = requestAnimationFrame(() => {
      fitView({
        nodes: focusId !== undefined ? [{ id: focusId }] : undefined,
        padding: 0.12,
        duration: CAMERA_DURATION_MS,
        interpolate: 'smooth',
      });
    });
    return () => cancelAnimationFrame(frame);
  }, [focus, fitView]);

  const handleCircleClick = useCallback(
    (circle: DiscoveryCircle, visibility: DiscoveryVisibility) => {
      if (visibility === 'hidden' || visibility === 'dimmed') {
        return;
      }

      if (visibility === 'container') {
        goUpOneLevel();
        return;
      }

      if (circle.kind === 'group') {
        const group = parseGroupFromCircleId(circle.id);
        if (group !== undefined) {
          onFocusChange({ level: 'group', group });
        }
        return;
      }

      if (circle.kind === 'type') {
        const type = parseTypeFromCircleId(circle.id);
        if (type !== undefined) {
          onFocusChange({
            level: 'type',
            group: getDiscoveryGroupId(type),
            type,
          });
        }
        return;
      }

      if (circle.kind === 'ki') {
        onSelectKi(circle.id);
      }
    },
    [goUpOneLevel, onFocusChange, onSelectKi]
  );

  const nodes = useMemo((): DiscoveryBubbleFlowNode[] => {
    return circles
      .filter((circle) => getCircleVisibility(circle, focus) !== 'hidden')
      .map((circle) => toFlowNode(circle, focus, handleCircleClick));
  }, [circles, focus, handleCircleClick]);

  const handlePaneClick = useCallback(() => {
    goUpOneLevel();
  }, [goUpOneLevel]);

  const reactFlowColorMode = colorMode === COLOR_MODES_STANDARD.dark ? 'dark' : 'light';

  return (
    <div css={canvasWrapperCss} data-test-subj="contextDiscoveryGraphCanvas">
      <ReactFlow
        nodes={nodes}
        edges={[]}
        nodeTypes={NODE_TYPES}
        colorMode={reactFlowColorMode}
        onPaneClick={handlePaneClick}
        nodesDraggable={false}
        nodesConnectable={false}
        elementsSelectable={false}
        minZoom={0.1}
        maxZoom={8}
        onlyRenderVisibleElements
        proOptions={{ hideAttribution: true }}
      >
        <Controls showInteractive={false} />
      </ReactFlow>
    </div>
  );
};

export const DiscoveryGraphCanvas = (props: DiscoveryGraphCanvasProps): React.ReactElement => (
  <ReactFlowProvider>
    <DiscoveryGraphCanvasFlow {...props} />
  </ReactFlowProvider>
);
