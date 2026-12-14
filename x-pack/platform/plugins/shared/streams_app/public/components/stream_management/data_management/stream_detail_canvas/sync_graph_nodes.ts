/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { isEqual } from 'lodash';
import type { Node, XYPosition } from '@xyflow/react';
import type { ClassicCanvasEdge } from './types';

export const getGraphNodeIds = (graphNodes: Array<{ id: string }>): string =>
  graphNodes.map((node) => node.id).join('\0');

const getComparableData = (data: Record<string, unknown>): Record<string, unknown> =>
  Object.fromEntries(Object.entries(data).filter(([, value]) => typeof value !== 'function'));

const hasNodeMetadataChanged = (current: Node, incoming: Node): boolean =>
  current.type !== incoming.type ||
  current.ariaLabel !== incoming.ariaLabel ||
  !isEqual(getComparableData(current.data), getComparableData(incoming.data));

/**
 * Merges the graph onto the live nodes without moving them. Undo and Redo restore older
 * nodes, so this adds what the graph gained since (a source saved at create) and drops the rest.
 */
export const syncCanvasNodes = <NodeType extends Node>(
  current: NodeType[],
  next: NodeType[],
  storedPositions: Readonly<Record<string, XYPosition>>
): NodeType[] => {
  const nextById = new Map(next.map((node) => [node.id, node]));
  const currentIds = new Set(current.map((node) => node.id));
  let didChange = false;

  const synced = current.flatMap((node) => {
    const incoming = nextById.get(node.id);
    if (!incoming) {
      didChange = true;
      return [];
    }
    if (!hasNodeMetadataChanged(node, incoming)) {
      return [node];
    }
    didChange = true;
    return [{ ...node, ariaLabel: incoming.ariaLabel, data: incoming.data }];
  });
  const added = next
    .filter((node) => !currentIds.has(node.id))
    .map((node) => {
      const storedPosition = storedPositions[node.id];
      return storedPosition ? { ...node, position: storedPosition } : node;
    });

  return didChange || added.length > 0 ? [...synced, ...added] : current;
};

/**
 * Edge data derived from the unit (what "Add processing" and "Add routing" act
 * on) can change while the edge ids stay the same, so it is merged onto the live edges.
 */
export const syncCanvasEdgeData = (
  current: ClassicCanvasEdge[],
  next: ClassicCanvasEdge[]
): ClassicCanvasEdge[] => {
  const nextById = new Map(next.map((edge) => [edge.id, edge]));
  let didChange = false;

  const synced = current.map((edge) => {
    const incoming = nextById.get(edge.id);
    if (!incoming || isEqual(edge.data, incoming.data)) {
      return edge;
    }

    didChange = true;
    return { ...edge, data: incoming.data };
  });

  return didChange ? synced : current;
};
