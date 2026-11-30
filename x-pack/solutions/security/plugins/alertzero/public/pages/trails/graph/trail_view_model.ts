/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { CanvasEdge, CanvasNode } from '@kbn/alertzero-graph';
import type { Trail, TrailAlertRef, TrailNode } from '@kbn/alertzero-common';
import { getFocusGroupNodeIds } from './trail_focus_path';
import {
  GROUP_ACTIONS_HEIGHT,
  GROUP_ALERT_ROW_HEIGHT,
  GROUP_BODY_PADDING,
  GROUP_TEXT_HEIGHT,
  NODE_BORDER_WIDTH,
  NODE_DETAIL_ROW_HEIGHT,
  NODE_HEADER_HEIGHT,
  NODE_NOTE_HEIGHT,
  NODE_REASON_HEIGHT,
  NODE_WIDTH,
  getNodeDetailCount,
  getNodeNoteCount,
} from './trail_node_layout';

/** The group cards list this many alerts inline; the rest are behind "Show all". */
export const MAX_VISIBLE_ALERT_ROWS = 5;

/** Layout box of a connector pill, as in the entity graph: the 26 px pill is centered in it. */
export const TRAIL_CONNECTOR_WIDTH = 220;
export const TRAIL_CONNECTOR_BOX_HEIGHT = 72;
/** Space between ranks of the trail graph, as in the entity graph. */
export const TRAIL_RANK_SEPARATION = 60;
/**
 * Canvas node data is a `Record<string, unknown>`, which the trail's interface-based node types are
 * not assignable to; the intersection is, and narrows by `type` like the node itself.
 */
export type TrailCanvasData = TrailNode & Record<string, unknown>;

export interface TrailNodeSize {
  width: number;
  height: number;
}

const CARD_BORDERS = 2 * NODE_BORDER_WIDTH;

/** A section under the header: a 1 px line and its content, nothing at all without content. */
const sectionHeight = (contentHeight: number): number =>
  contentHeight > 0 ? NODE_BORDER_WIDTH + contentHeight : 0;

/**
 * Height of a card from its structure: the header, the line with the reason of an unavailable
 * node, then the body of a group card or the details grid and notes of any other card.
 */
const getCardHeight = (node: TrailNode): number => {
  const reason = node.status === 'unavailable' && node.unavailableReason ? NODE_REASON_HEIGHT : 0;
  const body = (() => {
    if (node.type === 'classification' || node.type === 'triage_decision') {
      const rows = Math.max(Math.min(node.details.alertCount, MAX_VISIBLE_ALERT_ROWS), 0);
      return sectionHeight(
        2 * GROUP_BODY_PADDING +
          (node.type === 'triage_decision' ? GROUP_TEXT_HEIGHT : 0) +
          GROUP_ACTIONS_HEIGHT +
          rows * GROUP_ALERT_ROW_HEIGHT
      );
    }
    const detailRows = Math.ceil(getNodeDetailCount(node) / 2);
    return (
      sectionHeight(detailRows * NODE_DETAIL_ROW_HEIGHT) +
      sectionHeight(getNodeNoteCount(node) * NODE_NOTE_HEIGHT)
    );
  })();

  return NODE_HEADER_HEIGHT + CARD_BORDERS + reason + body;
};

/** Size reserved for a node: a pure function of its data, so it never depends on card state. */
export const getTrailNodeDataSize = (node: TrailNode): TrailNodeSize =>
  node.type === 'connector'
    ? { width: TRAIL_CONNECTOR_WIDTH, height: TRAIL_CONNECTOR_BOX_HEIGHT }
    : { width: NODE_WIDTH, height: getCardHeight(node) };

export const getTrailNodeSize = ({ data }: CanvasNode<TrailCanvasData>): TrailNodeSize =>
  getTrailNodeDataSize(data);

/**
 * The alerts a group card lists inline: the focus alert first, then the others in their order, at
 * most `maxRows` and never more than the alerts given.
 */
export const getVisibleAlerts = (
  alerts: readonly TrailAlertRef[],
  alertCount: number,
  maxRows: number = MAX_VISIBLE_ALERT_ROWS
): TrailAlertRef[] => {
  const limit = Math.max(Math.min(alertCount, maxRows, alerts.length), 0);
  const focus = alerts.filter(({ isFocus }) => isFocus);
  const others = alerts.filter(({ isFocus }) => !isFocus);
  return [...focus, ...others].slice(0, limit);
};

export const shortenAlertId = (id: string): string => (id.length > 12 ? `${id.slice(0, 8)}…` : id);

/** Without a focus group the initial view is centered on this many nodes from the start of the trail. */
export const INITIAL_FIT_NODE_COUNT = 6;

/**
 * The nodes the initial view is centered on: the classification, decision and investigation of the
 * group of the focus alert, else the first six nodes of the trail (the rule, the alerts, the batch,
 * their connectors and the first verdict) so the origin is legible when the trail opens.
 */
export const getInitialFitNodeIds = (trail: Trail): string[] => {
  const focusGroup = getFocusGroupNodeIds(trail);
  return focusGroup.length > 0
    ? focusGroup
    : trail.nodes.slice(0, INITIAL_FIT_NODE_COUNT).map(({ id }) => id);
};

export interface TrailCanvas {
  nodes: Array<CanvasNode<TrailCanvasData>>;
  edges: CanvasEdge[];
  /** The ids of the origin nodes (the `alerts` node), the only nodes the graph highlights. */
  highlightedNodeIds: string[];
}

/**
 * Maps a trail to the canvas model. As in the entity graph, the only highlighted nodes are the
 * origin: the ids of the `alerts` nodes, in trail order. Edges carry no label (it lives on the connector pill) and show
 * an arrowhead only when they do not end at a connector, as in the entity graph.
 */
export const toCanvas = (trail: Trail): TrailCanvas => {
  const connectorIds = new Set(
    trail.nodes.filter(({ type }) => type === 'connector').map(({ id }) => id)
  );

  return {
    nodes: trail.nodes.map((node) => ({
      id: node.id,
      type: node.type,
      data: node as TrailCanvasData,
    })),
    edges: trail.edges.map(({ id, source, target, state }) => ({
      id,
      source,
      target,
      state,
      showArrow: !connectorIds.has(target),
    })),
    highlightedNodeIds: trail.nodes.filter(({ type }) => type === 'alerts').map(({ id }) => id),
  };
};
