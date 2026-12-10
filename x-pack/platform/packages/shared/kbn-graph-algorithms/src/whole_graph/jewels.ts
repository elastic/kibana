/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

/** Crown jewels as nodes, in entity id order (Rust SPEC.md, decision 17). */
import { compareIds } from './id_table';
import type { NodeId, NodeTable } from './id_table';

/** The nodes of these ids, in entity id order (decision 17). Every id must be a node, once. */
export function jewelsFromIds(nodes: NodeTable, ids: readonly string[]): NodeId[] {
  if (ids.length === 0) throw new Error('no crown jewels were given');
  const jewels = ids.map((id) => {
    const node = nodes.lookup(id);
    if (node === undefined) throw new Error(`crown jewel ${id} is not a node of this graph`);
    return node;
  });
  jewels.sort((a, b) => compareIds(nodes.id(a), nodes.id(b)));
  for (let i = 1; i < jewels.length; i++) {
    if (jewels[i] === jewels[i - 1])
      throw new Error(`crown jewel ${nodes.id(jewels[i])} is listed twice`);
  }
  return jewels;
}

/** The crown jewels the load marked by criticality, in entity id order (decision 17). */
export function markedJewels(nodes: NodeTable): NodeId[] {
  const marked = [...nodes.crownJewels()].sort((a, b) => compareIds(nodes.id(a), nodes.id(b)));
  if (marked.length === 0)
    throw new Error('no crown jewels: none is marked by criticality, and no file lists any');
  return marked;
}
