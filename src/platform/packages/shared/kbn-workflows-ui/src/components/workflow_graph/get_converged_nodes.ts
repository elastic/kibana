/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import type { Node } from '@xyflow/react';

/** The part of a node's data this reads. */
interface ConvergeNodeData {
  readonly step?: { readonly name: string };
  readonly section?: { readonly memberStepNames: readonly string[] };
}

const getData = (node: Node): ConvergeNodeData => node.data as ConvergeNodeData;

const getSize = (node: Node): { width: number; height: number } => ({
  width:
    node.measured?.width ??
    node.width ??
    (typeof node.style?.width === 'number' ? node.style.width : 0),
  height:
    node.measured?.height ??
    node.height ??
    (typeof node.style?.height === 'number' ? node.style.height : 0),
});

/**
 * The step nodes of `previous` that a collapsed card in `next` now stands for, moved to the
 * middle of where they were and made transparent, so that when the layout switches to `next`
 * the card appears where its steps have gathered. Returns `undefined` when `next` has no card
 * for steps that are shown in `previous`, so there is nothing to gather.
 *
 * The steps a card hides are siblings in one list, so their positions share one coordinate
 * space (their parent's) and their middle is a plain average. Steps nested inside them move
 * with them; they only fade.
 */
export const getConvergedNodes = (
  previous: readonly Node[],
  next: readonly Node[]
): Node[] | undefined => {
  const previousIds = new Set(previous.map(({ id }) => id));
  const newCards = next.filter((node) => !previousIds.has(node.id) && getData(node).section);
  if (newCards.length === 0) return undefined;

  const previousByStepName = new Map<string, Node>();
  for (const node of previous) {
    const name = getData(node).step?.name;
    if (name !== undefined) previousByStepName.set(name, node);
  }

  const changed = new Map<string, Node>();
  for (const card of newCards) {
    const hidden = (getData(card).section?.memberStepNames ?? []).flatMap((name) => {
      const node = previousByStepName.get(name);
      return node ? [node] : [];
    });
    const hiddenIds = new Set(hidden.map(({ id }) => id));
    const outermost = hidden.filter(({ parentId }) => !parentId || !hiddenIds.has(parentId));
    const canGather =
      outermost.length > 0 && outermost.every((node) => node.parentId === outermost[0].parentId);

    const centers = outermost.map((node) => {
      const { width, height } = getSize(node);
      return { x: node.position.x + width / 2, y: node.position.y + height / 2 };
    });
    const middle = {
      x: centers.reduce((sum, { x }) => sum + x, 0) / (centers.length || 1),
      y: centers.reduce((sum, { y }) => sum + y, 0) / (centers.length || 1),
    };

    for (const node of hidden) {
      const faded = { ...node, style: { ...node.style, opacity: 0 } };
      if (canGather && outermost.includes(node)) {
        const { width, height } = getSize(node);
        changed.set(node.id, {
          ...faded,
          position: { x: middle.x - width / 2, y: middle.y - height / 2 },
        });
      } else {
        changed.set(node.id, faded);
      }
    }
  }

  return changed.size === 0 ? undefined : previous.map((node) => changed.get(node.id) ?? node);
};
