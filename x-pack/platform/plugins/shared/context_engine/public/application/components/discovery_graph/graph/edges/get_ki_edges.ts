/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { KiConnection } from '../../../../../../common/http_api/knowledge_indicators';
import { getKiKey, getNodeId } from '../../helpers';
import type {
  DiscoveryEdge,
  DiscoveryEdgeLink,
  DiscoveryFocus,
  DiscoveryLayout,
  DiscoveryNode,
  KiNode,
} from '../../types';
import { getFocusPath, isShownAtFocus } from '../focus/focus';

export interface GetKiEdgesParams {
  source: KiNode;
  connections: readonly KiConnection[];
  kiNodes: readonly KiNode[];
  layout: DiscoveryLayout;
  focus: DiscoveryFocus;
}

/** Nearest node, the given one or an ancestor, that an edge can point at. */
const getTargetNode = (
  layout: DiscoveryLayout,
  nodeId: string,
  focusPathIds: ReadonlySet<string>
): DiscoveryNode | undefined =>
  getFocusPath(layout, nodeId)
    .reverse()
    // Nodes on the focus path hold the children being shown, so nothing points at them. A KI of the
    // focused type that is not among the first MAX_KI_PAGE_SIZE the API returns is not drawn, and
    // would otherwise resolve to the focused type.
    .find((node) => isShownAtFocus(node, focusPathIds) && !focusPathIds.has(node.id));

export const getKiEdges = ({
  source,
  connections,
  kiNodes,
  layout,
  focus,
}: GetKiEdgesParams): DiscoveryEdge[] => {
  const focusPathIds = new Set(getFocusPath(layout, focus).map(({ id }) => id));
  const drawnKis = new Map(kiNodes.map((node) => [node.id, node]));
  const seenKiNodeIds = new Set<string>([source.id]);
  const edgesByTargetId = new Map<string, DiscoveryEdge>();

  for (const { ki, relation } of connections) {
    if (ki.index === undefined || ki.type === undefined) {
      continue;
    }

    const kiNodeId = getNodeId('ki', getKiKey({ index: ki.index, id: ki.id }));
    if (seenKiNodeIds.has(kiNodeId)) {
      continue;
    }
    seenKiNodeIds.add(kiNodeId);

    const typeId = getNodeId('type', ki.type);
    const typeNode = layout.byId.get(typeId);
    const drawnKi = drawnKis.get(kiNodeId);
    // An undrawn KI points at its type, or at its group when the type is not drawn.
    const target = drawnKi ?? getTargetNode(layout, typeId, focusPathIds);
    if (typeNode === undefined || target === undefined) {
      continue;
    }

    const link: DiscoveryEdgeLink = {
      label: ki.title || drawnKi?.label || ki.id,
      relation,
      typeLabel: typeNode.label,
      groupId: typeNode.groupId,
      destination: { focusId: typeId, kiNodeId },
    };

    const existing = edgesByTargetId.get(target.id);
    if (existing !== undefined) {
      // Another KI inside a type or group shape that already has an edge: add it to that edge.
      edgesByTargetId.set(target.id, { ...existing, links: [...existing.links, link] });
      continue;
    }

    edgesByTargetId.set(target.id, {
      id: `${source.id}->${target.id}`,
      sourceId: source.id,
      targetId: target.id,
      targetGroupId: target.groupId,
      links: [link],
    });
  }

  return [...edgesByTargetId.values()];
};
