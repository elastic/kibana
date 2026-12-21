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
  DiscoveryLayout,
  DiscoveryNode,
  KiNode,
  RenderedNode,
} from '../../types';

export interface GetKiEdgesParams {
  source: KiNode;
  connections: readonly KiConnection[];
  renderedNodes: readonly RenderedNode[];
  layout: DiscoveryLayout;
}

const findRendered = (renderedNodes: readonly RenderedNode[]): ReadonlyMap<string, RenderedNode> =>
  new Map(renderedNodes.map((entry) => [entry.node.id, entry]));

const resolveTargetNode = ({
  layout,
  renderedById,
  typeId,
}: {
  layout: DiscoveryLayout;
  renderedById: ReadonlyMap<string, RenderedNode>;
  typeId: string;
}): DiscoveryNode | undefined => {
  let current = layout.byId.get(typeId);

  while (current !== undefined) {
    const rendered = renderedById.get(current.id);
    if (rendered !== undefined) {
      if (rendered.isContainer) {
        return undefined;
      }
      return current;
    }

    if (current.parentId === undefined) {
      return undefined;
    }
    current = layout.byId.get(current.parentId);
  }

  return undefined;
};

const resolveTarget = ({
  ki,
  kiNodeId,
  layout,
  renderedById,
}: {
  ki: KiConnection['ki'];
  kiNodeId: string;
  layout: DiscoveryLayout;
  renderedById: ReadonlyMap<string, RenderedNode>;
}): { node: DiscoveryNode; typeId: string } | undefined => {
  const drawnKi = renderedById.get(kiNodeId);
  if (drawnKi !== undefined) {
    const { node } = drawnKi;
    return node.parentId === undefined ? undefined : { node, typeId: node.parentId };
  }
  if (ki.type === undefined) {
    return undefined;
  }
  const typeId = getNodeId('type', ki.type);
  const node = resolveTargetNode({ layout, renderedById, typeId });
  return node === undefined ? undefined : { node, typeId };
};

export const getKiEdges = ({
  source,
  connections,
  renderedNodes,
  layout,
}: GetKiEdgesParams): DiscoveryEdge[] => {
  const renderedById = findRendered(renderedNodes);
  const seenKiNodeIds = new Set<string>([source.id]);
  const edgesByTargetId = new Map<string, DiscoveryEdge>();

  for (const { ki, relation } of connections) {
    if (ki.index === undefined) {
      continue;
    }

    const kiNodeId = getNodeId('ki', getKiKey({ index: ki.index, id: ki.id }));
    if (seenKiNodeIds.has(kiNodeId)) {
      continue;
    }

    const target = resolveTarget({ ki, kiNodeId, layout, renderedById });
    if (target === undefined) {
      continue;
    }

    seenKiNodeIds.add(kiNodeId);
    const { node, typeId } = target;
    const existing = edgesByTargetId.get(node.id);

    if (existing !== undefined) {
      edgesByTargetId.set(node.id, {
        ...existing,
        count: existing.count + 1,
        destination: { focusId: node.id },
      });
      continue;
    }

    const drawnLabel = node.level === 'ki' ? node.label : undefined;
    edgesByTargetId.set(node.id, {
      id: `${source.id}->${node.id}`,
      sourceId: source.id,
      targetId: node.id,
      targetGroupId: node.groupId,
      label: ki.title || drawnLabel || ki.id,
      relation,
      count: 1,
      destination: { focusId: typeId, kiNodeId },
    });
  }

  return [...edgesByTargetId.values()];
};
