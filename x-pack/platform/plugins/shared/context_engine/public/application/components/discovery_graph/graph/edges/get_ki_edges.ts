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
import { getEdgeLine } from './get_edge_line';

export interface GetKiEdgesParams {
  source: KiNode;
  connections: readonly KiConnection[];
  renderedNodes: readonly RenderedNode[];
  layout: DiscoveryLayout;
}

const nonEmptyLabel = (label: string | undefined): string | undefined => {
  if (label === undefined || label.length === 0) {
    return undefined;
  }
  return label;
};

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

export const getKiEdges = (params: GetKiEdgesParams): DiscoveryEdge[] => {
  const { source, connections, renderedNodes, layout } = params;
  const renderedById = findRendered(renderedNodes);
  const seenKiNodeIds = new Set<string>();
  const edges: DiscoveryEdge[] = [];

  for (const connection of connections) {
    const { ki } = connection;
    if (ki.index === undefined) {
      continue;
    }

    const kiKey = getKiKey({ index: ki.index, id: ki.id });
    const kiNodeId = getNodeId('ki', kiKey);

    if (kiNodeId === source.id || seenKiNodeIds.has(kiNodeId)) {
      continue;
    }

    const drawnKi = renderedById.get(kiNodeId);
    let targetNode: DiscoveryNode | undefined;
    let resolvedTypeId: string;

    if (drawnKi !== undefined) {
      const { node } = drawnKi;
      if (node.level !== 'ki') {
        continue;
      }
      if (node.parentId === undefined) {
        continue;
      }
      targetNode = node;
      resolvedTypeId = node.parentId;
    } else {
      const type = ki.type;
      if (type === undefined) {
        continue;
      }
      const typeNodeId = getNodeId('type', type);
      if (!layout.byId.has(typeNodeId)) {
        continue;
      }
      targetNode = resolveTargetNode({ layout, renderedById, typeId: typeNodeId });
      if (targetNode === undefined) {
        continue;
      }
      resolvedTypeId = typeNodeId;
    }

    const line = getEdgeLine(source, targetNode);
    if (line === undefined) {
      continue;
    }

    const drawnLabel =
      drawnKi !== undefined && drawnKi.node.level === 'ki' ? drawnKi.node.label : undefined;
    const label = nonEmptyLabel(ki.title) ?? nonEmptyLabel(drawnLabel) ?? ki.id;

    seenKiNodeIds.add(kiNodeId);
    edges.push({
      id: `${source.id}->${kiNodeId}`,
      sourceId: source.id,
      targetId: targetNode.id,
      label,
      line,
      destination: { typeId: resolvedTypeId, kiNodeId },
    });
  }

  return edges;
};
