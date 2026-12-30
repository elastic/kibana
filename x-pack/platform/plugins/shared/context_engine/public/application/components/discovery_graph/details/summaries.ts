/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { GROUPS } from '../graph/levels';
import { compareNodesByCountThenLabel, getGroupNode, getTypeNodesOf } from '../helpers';
import type { DiscoveryLayout, GroupNode, TypeNode } from '../types';

export interface GroupSummary {
  node: GroupNode;
  typeCount: number;
  documentCount: number;
}

export interface TypeSummary {
  node: TypeNode;
  documentCount: number;
}

export const getGroupSummaries = (layout: DiscoveryLayout): GroupSummary[] =>
  GROUPS.flatMap(({ id }) => {
    const node = getGroupNode(layout, id);
    if (node === undefined) {
      return [];
    }
    const typeChildren = getTypeNodesOf(layout, node);
    const childDocumentSum = typeChildren.reduce((sum, typeNode) => sum + (typeNode.count ?? 0), 0);
    return [
      {
        node,
        typeCount: typeChildren.length,
        documentCount: node.count ?? childDocumentSum,
      },
    ];
  });

export const getTypeSummaries = (layout: DiscoveryLayout, groupNode: GroupNode): TypeSummary[] =>
  getTypeNodesOf(layout, groupNode)
    .sort(compareNodesByCountThenLabel)
    .map((typeNode) => ({
      node: typeNode,
      documentCount: typeNode.count ?? 0,
    }));
