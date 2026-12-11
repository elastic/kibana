/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { useEuiShadow, useEuiTheme, useGeneratedHtmlId } from '@elastic/eui';
import { Position, useReactFlow, useViewportStore, ViewportPortal } from '@xyflow/react';
import type { Node } from '@xyflow/react';
import React, { useMemo } from 'react';
import { i18n } from '@kbn/i18n';
import type { LayoutDirection } from '@kbn/workflows';
import { computeEdgePath } from './compute_edge_path';
import type { InsertionPoints } from './compute_insertion_points';
import {
  computePendingInsertConnector,
  computePendingInsertOrigin,
  PENDING_NODE_HEIGHT,
  PENDING_NODE_WIDTH,
  type PendingInsertVisual,
} from './pending_insert';
import { errorPortEdgeStyle, PORT_DOT_SIZE, STEP_PORT } from './port_geometry';

export interface WorkflowGraphPendingNodeProps {
  readonly pending: PendingInsertVisual;
  readonly nodes: readonly Node[];
  readonly insertionPoints: InsertionPoints;
  readonly direction: LayoutDirection;
}

/**
 * In-progress insert indicator: an empty dashed card while choosing an action.
 * An overlay edge connects from the preceding node when one exists; on an empty
 * canvas the card is centered in the viewport instead.
 */
export function WorkflowGraphPendingNode({
  pending,
  nodes,
  insertionPoints,
  direction,
}: WorkflowGraphPendingNodeProps) {
  const { euiTheme } = useEuiTheme();
  const nodeShadow = useEuiShadow('xs', { border: 'none' });
  const { getViewport } = useReactFlow();
  // Unique per mount: SVG `url(#id)` resolves document-wide, so a fixed id would
  // let a second canvas on the page pick up this canvas's marker.
  const arrowId = useGeneratedHtmlId({ prefix: 'workflowGraphPendingNodeArrow' });
  const viewportWidth = useViewportStore((s) => s.width);
  const viewportHeight = useViewportStore((s) => s.height);

  const layoutOrigin = useMemo(
    () => computePendingInsertOrigin(pending.context, nodes, insertionPoints, direction),
    [pending.context, nodes, insertionPoints, direction]
  );

  const origin = useMemo(() => {
    if (layoutOrigin) return layoutOrigin;
    // Empty-canvas insert: place the draft in the middle of the visible pane.
    if (
      (pending.context.mode !== 'step' && pending.context.mode !== 'trigger') ||
      viewportWidth <= 0 ||
      viewportHeight <= 0
    ) {
      return undefined;
    }
    const { x, y, zoom } = getViewport();
    return {
      x: (viewportWidth / 2 - x) / zoom - PENDING_NODE_WIDTH / 2,
      y: (viewportHeight / 2 - y) / zoom - PENDING_NODE_HEIGHT / 2,
    };
  }, [layoutOrigin, pending.context.mode, viewportWidth, viewportHeight, getViewport]);

  const connector = useMemo(
    () =>
      origin && layoutOrigin
        ? computePendingInsertConnector(pending.context, origin, nodes, insertionPoints, direction)
        : undefined,
    [pending.context, origin, layoutOrigin, nodes, insertionPoints, direction]
  );

  if (!origin) return null;

  const isTriggerDraft = pending.context.mode === 'trigger';
  const isHorizontal = direction === 'LR';
  const borderRadius = euiTheme.border.radius.panel;
  const ariaLabel = i18n.translate('workflowsUi.graph.pendingChoosingAria', {
    defaultMessage: 'Choose a step to add here',
  });

  const edgeStroke = connector?.isFailure
    ? euiTheme.colors.danger
    : euiTheme.colors.borderBaseProminent;
  const edgePath = connector
    ? computeEdgePath({
        sourceX: connector.sourceX,
        sourceY: connector.sourceY,
        targetX: connector.targetX,
        targetY: connector.targetY,
        // Failure always leaves Bottom (orientation-invariant error port).
        // LR enters the left edge; TB enters the top.
        sourcePosition: connector.isFailure || !isHorizontal ? Position.Bottom : Position.Right,
        targetPosition: connector.isFailure
          ? isHorizontal
            ? Position.Left
            : Position.Top
          : isHorizontal
            ? Position.Left
            : Position.Top,
        isFailure: connector.isFailure,
      }).path
    : undefined;

  return (
    <ViewportPortal>
      {connector && edgePath && (
        <svg
          style={{
            position: 'absolute',
            overflow: 'visible',
            pointerEvents: 'none',
            width: 1,
            height: 1,
          }}
          aria-hidden={true}
          data-test-subj="workflowGraphPendingNodeEdge"
        >
          <defs>
            <marker
              id={arrowId}
              markerWidth="6"
              markerHeight="6"
              refX="6"
              refY="3"
              orient="auto"
              markerUnits="strokeWidth"
            >
              <path d="M0,0 L0,6 L6,3 z" fill={edgeStroke} />
            </marker>
          </defs>
          <path
            d={edgePath}
            fill="none"
            stroke={edgeStroke}
            strokeWidth={1}
            markerEnd={`url(#${arrowId})`}
          />
        </svg>
      )}
      <div
        role="status"
        aria-label={ariaLabel}
        data-test-subj="workflowGraphPendingNode"
        data-phase={pending.phase}
        style={{
          position: 'absolute',
          transform: `translate(${origin.x}px, ${origin.y}px)`,
          width: PENDING_NODE_WIDTH,
          height: PENDING_NODE_HEIGHT,
          pointerEvents: 'none',
        }}
        css={[
          {
            boxSizing: 'border-box',
            borderRadius,
            border: `${euiTheme.border.width.thin} dashed ${euiTheme.colors.borderBaseProminent}`,
            background: euiTheme.colors.backgroundBasePlain,
            overflow: 'visible',
          },
          nodeShadow,
        ]}
      >
        <PendingDraftPorts isHorizontal={isHorizontal} isTrigger={isTriggerDraft} />
      </div>
    </ViewportPortal>
  );
}

/** Decorative ports — match real nodes even before a type is chosen. */
function PendingDraftPorts({
  isHorizontal,
  isTrigger,
}: {
  readonly isHorizontal: boolean;
  readonly isTrigger: boolean;
}) {
  const { euiTheme } = useEuiTheme();
  const pinBase = {
    position: 'absolute' as const,
    width: PORT_DOT_SIZE,
    height: PORT_DOT_SIZE,
    borderRadius: '50%',
    boxShadow: `0 0 0 2px ${euiTheme.colors.backgroundBasePlain}`,
    pointerEvents: 'none' as const,
  };

  return (
    <div
      data-test-subj="workflowGraphPendingNodePorts"
      css={{
        position: 'absolute',
        ...(isHorizontal
          ? { top: 0, bottom: 0, right: 0, width: 0, height: '100%' }
          : { left: 0, right: 0, bottom: 0, height: 0, width: '100%' }),
        overflow: 'visible',
        pointerEvents: 'none',
      }}
      aria-hidden={true}
    >
      <span
        data-test-subj="workflowGraphPendingPort-step"
        css={{
          ...pinBase,
          ...(isHorizontal
            ? {
                right: -(PORT_DOT_SIZE / 2),
                top: STEP_PORT,
                transform: 'translateY(-50%)',
              }
            : {
                left: STEP_PORT,
                bottom: -(PORT_DOT_SIZE / 2),
                transform: 'translateX(-50%)',
              }),
          background: euiTheme.colors.borderBaseProminent,
        }}
      />
      {!isTrigger ? (
        <span
          data-test-subj="workflowGraphPendingPort-error"
          css={{
            ...pinBase,
            ...errorPortEdgeStyle(PORT_DOT_SIZE / 2),
            background: euiTheme.colors.danger,
          }}
        />
      ) : null}
    </div>
  );
}
