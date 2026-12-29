/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { mathWithUnits } from '@elastic/eui';
import murmurhash from 'murmurhash';
import type { CSSProperties } from 'react';
import { ZOOM_CSS_VARIABLE } from './constants';
import type { GroupId, LevelId } from './graph/levels';
import type { DiscoveryLayout, DiscoveryNode, GroupNode, TypeNode } from './types';

interface NodeWithCountAndLabel {
  readonly count?: number;
  readonly label: string;
}

export const compareNodesByCountThenLabel = (
  a: NodeWithCountAndLabel,
  b: NodeWithCountAndLabel
): number => {
  const countDiff = (b.count ?? 0) - (a.count ?? 0);
  if (countDiff !== 0) {
    return countDiff;
  }
  return a.label.localeCompare(b.label);
};

const isGroupNode = (node: DiscoveryNode): node is GroupNode => node.level === 'group';

const isTypeNode = (node: DiscoveryNode): node is TypeNode => node.level === 'type';

export const getGroupNode = (layout: DiscoveryLayout, groupId: GroupId): GroupNode | undefined =>
  layout.nodes.find((node): node is GroupNode => isGroupNode(node) && node.groupId === groupId);

export const getTypeNodesOf = (
  layout: DiscoveryLayout,
  groupNode: Pick<GroupNode, 'id'>
): TypeNode[] =>
  layout.nodes.filter(
    (node): node is TypeNode => isTypeNode(node) && node.parentId === groupNode.id
  );

export const getNodeId = (level: LevelId, key: string): string => `${level}:${key}`;

/** The KI id in a KI node id, also for a KI that is not drawn. */
export const getKiId = (kiNodeId: string): string => kiNodeId.slice(getNodeId('ki', '').length);

const UINT32_RANGE = 2 ** 32;

/** Deterministic pseudo-random number in [0, 1) derived from a string. */
export const hashToUnit = (text: string): number => murmurhash.v3(text) / UINT32_RANGE;

/** Cancels the viewport zoom so an element keeps its on-screen size. Needs `transformOrigin: '0 0'`. */
export const ZOOM_COMPENSATION_SCALE = `scale(calc(1 / var(${ZOOM_CSS_VARIABLE})))`;

/** Keeps an EUI length, such as `1px` or `0.875rem`, the same size on screen at every zoom. */
export const toScreenLength = (length: CSSProperties['width']): string =>
  `calc(${mathWithUnits(length, (value) => value)} / var(${ZOOM_CSS_VARIABLE}))`;

/** Converts a horizontal size in flow px to the unscaled units of a zoom-compensated label. */
export const toLabelLength = (flowPx: number): string =>
  `calc(${flowPx}px * var(${ZOOM_CSS_VARIABLE}))`;

/** Top-left corner of the circle's bounding box. */
export const getBoundingBoxOrigin = ({
  cx,
  cy,
  r,
}: Pick<DiscoveryNode, 'cx' | 'cy' | 'r'>): { x: number; y: number } => ({
  x: cx - r,
  y: cy - r,
});
