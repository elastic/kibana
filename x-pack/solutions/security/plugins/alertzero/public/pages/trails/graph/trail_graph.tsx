/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React, { useMemo } from 'react';
import { css } from '@emotion/react';
import type { NodeProps } from '@xyflow/react';
import { GraphCanvas } from '@kbn/alertzero-graph';
import type { CanvasNode } from '@kbn/alertzero-graph';
import type { Trail, TrailNode } from '@kbn/alertzero-common';
import { TrailAlertGroupCard } from './trail_alert_group_card';
import { TrailConnectorNode } from './trail_connector_node';
import { TrailNodeCard } from './trail_node_card';
import { GRAPH_REGION_LABEL } from '../translations';
import { TrailOriginContext } from './trail_origin_context';
import { TrailNodesContext } from './trail_nodes_context';
import {
  TRAIL_RANK_SEPARATION,
  getInitialFitNodeIds,
  getTrailNodeSize,
  toCanvas,
} from './trail_view_model';
import type { TrailCanvasData, TrailNodeSize } from './trail_view_model';

// Module scope: the canvas needs a referentially stable map.
const NODE_TYPES: Record<TrailNode['type'], React.ComponentType<NodeProps>> = {
  detection_rule: TrailNodeCard,
  alerts: TrailNodeCard,
  triage_batch: TrailNodeCard,
  classification: TrailAlertGroupCard,
  triage_decision: TrailAlertGroupCard,
  investigation: TrailNodeCard,
  proposal: TrailNodeCard,
  proposal_creation: TrailNodeCard,
  review: TrailNodeCard,
  outcome: TrailNodeCard,
  connector: TrailConnectorNode,
};

// The canvas passes the node data it was given, which is always a trail node here.
const getNodeSize = (node: CanvasNode): TrailNodeSize =>
  getTrailNodeSize(node as CanvasNode<TrailCanvasData>);

/** The trail opens at this zoom at most, so the cards of the first nodes are legible. */
const INITIAL_MAX_ZOOM = 0.6;

const GRAPH_STYLE = css`
  width: 100%;
  height: 70vh;
  min-height: 420px;
`;

/**
 * Draws a trail left to right; as in the entity graph only the origin (the alerts node) is highlighted. It opens centered on the
 * focus alert's group (else on the first nodes of the trail) at about 60% zoom; the fit control fits all.
 */
export const TrailGraph: React.FC<{ trail: Trail }> = ({ trail }) => {
  const { nodes, edges, highlightedNodeIds } = useMemo(() => toCanvas(trail), [trail]);
  const initialFitNodeIds = useMemo(() => getInitialFitNodeIds(trail), [trail]);
  const originIds = useMemo(() => new Set(highlightedNodeIds), [highlightedNodeIds]);
  const nodesById = useMemo(() => new Map(trail.nodes.map((node) => [node.id, node])), [trail]);

  return (
    <div
      data-test-subj="trailGraph"
      role="region"
      aria-label={GRAPH_REGION_LABEL}
      css={GRAPH_STYLE}
    >
      <TrailOriginContext.Provider value={originIds}>
        <TrailNodesContext.Provider value={nodesById}>
          <GraphCanvas
            nodes={nodes}
            edges={edges}
            nodeTypes={NODE_TYPES}
            getNodeSize={getNodeSize}
            direction="LR"
            rankSeparation={TRAIL_RANK_SEPARATION}
            interactive
            showMinimap={false}
            highlightedNodeIds={highlightedNodeIds}
            initialFitNodeIds={initialFitNodeIds}
            initialMaxZoom={INITIAL_MAX_ZOOM}
          />
        </TrailNodesContext.Provider>
      </TrailOriginContext.Provider>
    </div>
  );
};
