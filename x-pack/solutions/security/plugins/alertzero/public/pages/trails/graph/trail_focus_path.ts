/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { Trail, TrailEdge, TrailEdgeKind, TrailNode } from '@kbn/alertzero-common';
import { isGroupNode } from '../trail_shared';

/** A link of the trail: what one connector node and its two edges stand for. */
interface TrailLink {
  source: string;
  target: string;
  kind: TrailEdgeKind;
  state: TrailEdge['state'];
}

interface ConnectedLink extends TrailLink {
  /** The connector node that draws the link, when it is drawn as one. */
  connectorId?: string;
}

/**
 * Folds every connector and its two edges back into the link it draws, so the lookup below sees the
 * topology as it was before links were nodes. An edge between two plain nodes is a link as it is;
 * an edge to or from a connector that has no counterpart on the other side is dropped.
 */
export const foldConnectors = ({
  nodes,
  edges,
}: Pick<Trail, 'nodes' | 'edges'>): ConnectedLink[] => {
  const connectorIds = new Set(
    nodes.filter(({ type }) => type === 'connector').map(({ id }) => id)
  );
  const plainLinks = edges
    .filter(({ source, target }) => !connectorIds.has(source) && !connectorIds.has(target))
    .map(({ source, target, kind, state }) => ({ source, target, kind, state }));
  const connectorLinks = [...connectorIds].flatMap((connectorId) =>
    edges
      .filter(({ target }) => target === connectorId)
      .flatMap(({ source, kind, state }) =>
        edges
          .filter((outEdge) => outEdge.source === connectorId)
          .map(({ target }) => ({ source, target, kind, state, connectorId }))
      )
  );
  return [...plainLinks, ...connectorLinks];
};

// Reads the alert list defensively: a node the server shaped differently is not a group of the focus.
const containsFocusAlert = (node: TrailNode, focusAlertId: string | undefined): boolean => {
  const alerts = isGroupNode(node) ? node.details?.alerts : undefined;
  return (
    Array.isArray(alerts) &&
    alerts.some(({ id, isFocus }) => isFocus || (focusAlertId !== undefined && id === focusAlertId))
  );
};

/**
 * The ids of the group of the focus alert that the initial view centers on, in trail order: the
 * `classification` and `triage_decision` nodes that list the alert and the Investigation the decision
 * is `recorded_in`. Empty without a focus alert, when no group lists it, or on a trail of another shape.
 */
export const getFocusGroupNodeIds = (trail: Trail): string[] => {
  const { focusAlertId, nodes: allNodes } = trail;
  const nodes = allNodes.filter(({ type }) => type !== 'connector');
  const groupNodes = nodes.filter((node) => containsFocusAlert(node, focusAlertId));
  if (groupNodes.length === 0) return [];

  const nodesById = new Map(nodes.map((node) => [node.id, node]));
  const decisionIds = new Set(
    groupNodes.filter(({ type }) => type === 'triage_decision').map(({ id }) => id)
  );
  const investigationIds = new Set(
    foldConnectors(trail).flatMap(({ source, target, kind }) =>
      decisionIds.has(source) &&
      kind === 'recorded_in' &&
      nodesById.get(target)?.type === 'investigation'
        ? [target]
        : []
    )
  );

  return allNodes
    .filter(({ id }) => groupNodes.some((node) => node.id === id) || investigationIds.has(id))
    .map(({ id }) => id);
};
