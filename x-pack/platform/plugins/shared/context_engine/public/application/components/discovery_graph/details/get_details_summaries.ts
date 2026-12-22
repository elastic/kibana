/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { GROUPS } from '../graph/levels';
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

const isGroupNode = (node: DiscoveryLayout['nodes'][number]): node is GroupNode =>
  node.level === 'group';

const isTypeNode = (node: DiscoveryLayout['nodes'][number]): node is TypeNode =>
  node.level === 'type';

const typeDocumentCount = (node: TypeNode): number => node.count ?? 0;

const compareTypeSummaries = (a: TypeSummary, b: TypeSummary): number => {
  const countDiff = b.documentCount - a.documentCount;
  if (countDiff !== 0) {
    return countDiff;
  }
  return a.node.label.localeCompare(b.node.label);
};

const typeChildrenOf = (layout: DiscoveryLayout, groupNode: GroupNode): TypeNode[] =>
  layout.nodes.filter(
    (node): node is TypeNode => isTypeNode(node) && node.parentId === groupNode.id
  );

export const getGroupSummaries = (layout: DiscoveryLayout): GroupSummary[] =>
  GROUPS.flatMap(({ id }) => {
    const node = layout.nodes.find(
      (candidate): candidate is GroupNode => isGroupNode(candidate) && candidate.groupId === id
    );
    if (node === undefined) {
      return [];
    }
    const typeChildren = typeChildrenOf(layout, node);
    const childDocumentSum = typeChildren.reduce(
      (sum, typeNode) => sum + typeDocumentCount(typeNode),
      0
    );
    return [
      {
        node,
        typeCount: typeChildren.length,
        documentCount: node.count ?? childDocumentSum,
      },
    ];
  });

export const getTypeSummaries = (layout: DiscoveryLayout, groupNode: GroupNode): TypeSummary[] =>
  typeChildrenOf(layout, groupNode)
    .map((typeNode) => ({
      node: typeNode,
      documentCount: typeDocumentCount(typeNode),
    }))
    .sort(compareTypeSummaries);
