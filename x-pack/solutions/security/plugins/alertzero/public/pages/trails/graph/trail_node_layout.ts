/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { TrailNode } from '@kbn/alertzero-common';
import { getEvidencePrevalenceLine } from './trail_evidence_headline';
import { getInvestigationCardLine } from './trail_investigation_headline';

/*
 * Geometry of a trail node card. The card is drawn at exactly the height the layout reserves for it
 * (`getTrailNodeSize`), so every line of the card has a fixed height: these constants are the only
 * place both sides read.
 */

/** Width of a node card, as the entity card of the cloud graph. */
export const NODE_WIDTH = 300;
/** Width of a note card (the evidence note): narrower than a step card, as it is a side note. */
export const NOTE_NODE_WIDTH = 260;
/** Corner radius of the card, its icon box and the stacked ghost behind it. */
export const NODE_BORDER_RADIUS = 12;
/** Height of the card header: icon box, title and subtitle, status badge. */
export const NODE_HEADER_HEIGHT = 60;
/** Size of the icon box in the header. */
export const NODE_ICON_BOX_SIZE = 40;
/** Border of the card and of the lines between its sections. */
export const NODE_BORDER_WIDTH = 1;
/** Height of one row of the details grid (two cells per row). */
export const NODE_DETAIL_ROW_HEIGHT = 60;
/** Height of the line that gives the reason of an unavailable node. */
export const NODE_REASON_HEIGHT = 32;
/** Height of one note line under the details grid. */
export const NODE_NOTE_HEIGHT = 24;
/** Height of the explanation line of a decision card. */
export const GROUP_TEXT_HEIGHT = 20;
/** Height of the row with the "Show all" and "View in Alerts" actions of a group card. */
export const GROUP_ACTIONS_HEIGHT = 28;
/** Height of one alert row of a group card. */
export const GROUP_ALERT_ROW_HEIGHT = 36;
/** Vertical padding of the body of a group card. */
export const GROUP_BODY_PADDING = 8;
/** The ghost behind a grouped card peeks out this far below it. */
export const STACKED_GHOST_OFFSET = 8;
/** The ghost behind a grouped card is a little narrower than the card. */
export const STACKED_GHOST_SCALE = 0.95;

/** Number of cells in the details grid of a node type; the card height follows from it. */
const DETAIL_COUNTS: Readonly<Record<TrailNode['type'], number>> = {
  detection_rule: 2,
  alerts: 3,
  triage_batch: 4,
  evidence: 0,
  classification: 0,
  triage_decision: 0,
  investigation: 2,
  proposal: 4,
  proposal_creation: 4,
  review: 1,
  outcome: 1,
  connector: 0,
};

/** The node types drawn as a compact note card beside the spine, not as a step of it. */
const NOTE_NODE_TYPES: ReadonlySet<TrailNode['type']> = new Set(['evidence']);

/** Whether the node is drawn as a compact note card: no details grid, the badge only when unavailable. */
export const isNoteNode = ({ type }: TrailNode): boolean => NOTE_NODE_TYPES.has(type);

/** Cells in the details grid of a node: a function of its type only, so layout never depends on state. */
export const getNodeDetailCount = (node: TrailNode): number =>
  Object.prototype.hasOwnProperty.call(DETAIL_COUNTS, node.type) ? DETAIL_COUNTS[node.type] : 0;

/** Note lines a node can show under the grid, from its data only. */
export const getNodeNoteCount = (node: TrailNode): number => {
  // The headline of the evidence note: its prevalence, one line, only when the node states it.
  if (node.type === 'evidence') return getEvidencePrevalenceLine(node) === undefined ? 0 : 1;
  // The info line of an Investigation: its entities and events, one line, only when it recorded some.
  if (node.type === 'investigation') return getInvestigationCardLine(node) === undefined ? 0 : 1;
  if (node.type !== 'proposal') return 0;
  const { openedByEarlierBatch, otherAlertCount } = node.details;
  return [
    node.status === 'pending_creation',
    Boolean(openedByEarlierBatch),
    Boolean(otherAlertCount),
  ].filter(Boolean).length;
};
