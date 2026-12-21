/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { KiListItem } from '../../../../common/http_api/knowledge_indicators';
import type { GroupId, LevelId } from './graph/levels';

/** Id of the focused group or type node. `undefined` is the whole graph. */
export type DiscoveryFocus = string | undefined;

interface BaseDiscoveryNode {
  id: string;
  level: LevelId;
  /** The group the node is in, or is. Decides its color. */
  groupId: GroupId;
  /** What the node was built from: group id, KI type, or `<index>:<id>` for a KI. */
  key: string;
  label: string;
  count?: number;
  /** `undefined` for top-level nodes. */
  parentId?: string;
  /** Circle centre and radius, in world units. */
  cx: number;
  cy: number;
  r: number;
}

export interface GroupNode extends BaseDiscoveryNode {
  level: 'group';
}

export interface TypeNode extends BaseDiscoveryNode {
  level: 'type';
}

export interface KiNode extends BaseDiscoveryNode {
  level: 'ki';
  /** The type node the KI is packed in. */
  parentId: string;
  /** Radius of the drawn dot, once placed in its cell. `r` is the room around it, for the label. */
  dotR?: number;
  /** Where to fetch the document, so nothing parses it back out of `key`. */
  ki: Pick<KiListItem, 'id' | 'index'>;
}

export type DiscoveryNode = GroupNode | TypeNode | KiNode;

export interface DiscoveryLayout {
  /** Groups and types, flat. KIs are packed on demand and are not part of the layout. */
  nodes: readonly DiscoveryNode[];
  byId: ReadonlyMap<string, DiscoveryNode>;
}

export interface RenderedNode {
  node: DiscoveryNode;
  /** On the focus path: it holds the children being shown, so it has no label or click. */
  isContainer: boolean;
  /** The focused node, or the selected KI. */
  isSelected: boolean;
  /** Outside the focused node and its path, or a KI unrelated to the selected KI, so it fades out. */
  isDimmed: boolean;
  /** Whether its label is drawn below the shape. */
  isLabelVisible: boolean;
}

export interface DiscoveryEdgeDestination {
  /** Type node to focus. */
  focusId: string;
  /** KI to select after the focus change. */
  kiNodeId: string;
}

/** One referenced KI behind an edge. */
export interface DiscoveryEdgeLink {
  /** Title of the referenced KI. */
  label: string;
  /** Relationship type from the connections API, e.g. `hosts` or `about`. */
  relation: string;
  /** Label of the KI's type node, e.g. `known issue`. */
  typeLabel: string;
  groupId: GroupId;
  destination: DiscoveryEdgeDestination;
}

/** A reference from the selected KI to one or more other KIs. */
export interface DiscoveryEdge {
  id: string;
  /** Node the edge starts at: the selected KI. */
  sourceId: string;
  /** Node the edge ends at: the referenced KI, or its type or group when that KI is not drawn. */
  targetId: string;
  /** Group of the target node. Decides the edge color. */
  targetGroupId: GroupId;
  /** The referenced KIs, in connection order. Several when undrawn KIs share a type or group node. */
  links: readonly [DiscoveryEdgeLink, ...DiscoveryEdgeLink[]];
}
