/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { CanvasEdge, CanvasNode } from '@kbn/alertzero-graph';
import type { Trail, TrailAlertRef, TrailNode } from '@kbn/alertzero-common';
import { getFocusTargets } from './trail_focus_targets';
import { getStartViewNodeIds } from './trail_start_view';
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
  NOTE_NODE_WIDTH,
  getNodeDetailCount,
  getNodeNoteCount,
  isNoteNode,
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
 * node, then the body of a group card or the details grid and notes of any other card. A note card
 * has no grid: its notes are its one headline line.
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
    : { width: isNoteNode(node) ? NOTE_NODE_WIDTH : NODE_WIDTH, height: getCardHeight(node) };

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

/**
 * The nodes the initial view is centered on: the nodes of the first focus target (the pipeline of the
 * proposal of the focus alert's group when it is in progress, else the group's classification, decision
 * and investigation, else the first proposal in progress), else the start of the trail, so the origin
 * is legible when the trail opens (the evidence note is part of that view, and left out of the others).
 */
export const getInitialFitNodeIds = (trail: Trail): string[] => {
  const [firstTarget] = getFocusTargets(trail);
  return firstTarget ? firstTarget.nodeIds : getStartViewNodeIds(trail);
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
 * an arrowhead only when they do not end at a connector, as in the entity graph. The evidence node is a side note
 * of the source of its `context` edge (`asideOf`), which the canvas draws above that node on a dotted line with no
 * arrow and no connector; without such an edge it is laid out like any node.
 */
export const toCanvas = (trail: Trail): TrailCanvas => {
  const connectorIds = new Set(
    trail.nodes.filter(({ type }) => type === 'connector').map(({ id }) => id)
  );
  const anchorByNoteId = new Map<string, string>();
  trail.edges.forEach(({ kind, source, target }) => {
    if (kind === 'context' && !anchorByNoteId.has(target)) anchorByNoteId.set(target, source);
  });

  return {
    nodes: trail.nodes.map((node) => {
      const anchorId = node.type === 'evidence' ? anchorByNoteId.get(node.id) : undefined;
      return {
        id: node.id,
        type: node.type,
        data: node as TrailCanvasData,
        ...(anchorId === undefined ? {} : { asideOf: anchorId }),
      };
    }),
    edges: trail.edges.map(({ id, source, target, state, kind }) => ({
      id,
      source,
      target,
      state,
      showArrow: kind !== 'context' && !connectorIds.has(target),
    })),
    highlightedNodeIds: trail.nodes.filter(({ type }) => type === 'alerts').map(({ id }) => id),
  };
};
