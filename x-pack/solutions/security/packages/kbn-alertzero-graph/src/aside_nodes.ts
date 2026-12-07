/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { CanvasNode } from './types';

/**
 * Maps the id of every aside (a side note) to the id of its anchor. A node is an aside when its
 * `asideOf` names a node that is in `nodes` and does not name a present node itself; any other
 * `asideOf` (absent anchor, anchor that is a side note, a node naming itself or two nodes naming each
 * other) is ignored and the node is laid out like any other. The layout and the canvas share this rule.
 */
export const getAsideAnchors = (nodes: readonly CanvasNode[]): ReadonlyMap<string, string> => {
  const nodeIds = new Set(nodes.map(({ id }) => id));
  const namesPresentNode = (asideOf: string | undefined): asideOf is string =>
    asideOf !== undefined && nodeIds.has(asideOf);
  const noteIds = new Set(
    nodes.filter(({ asideOf }) => namesPresentNode(asideOf)).map(({ id }) => id)
  );
  const anchors = new Map<string, string>();

  nodes.forEach(({ id, asideOf }) => {
    if (namesPresentNode(asideOf) && !noteIds.has(asideOf)) {
      anchors.set(id, asideOf);
    }
  });

  return anchors;
};
