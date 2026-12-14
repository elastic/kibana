/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { JoinMember, JoinSignal } from '../../../../common/join_candidates';

/**
 * The names of the topology nodes a signal or member is about: the `nodes` it carries plus its
 * entity's name when that is a `service`. Sorted and without repeats, so every consumer reads the
 * same list.
 */
export const getNodes = ({
  entity,
  nodes,
}: Pick<JoinSignal | JoinMember, 'entity' | 'nodes'>): string[] => {
  const names = [...(nodes ?? []), ...(entity.type === 'service' ? [entity.name] : [])];
  return [...new Set(names)].sort();
};

/**
 * The nodes a stored signal links, read from `details.linked_feature_ids` that its strategy keeps
 * for the judge's tools. Only strings count. An id is a feature id, not necessarily a topology
 * node name: the caller keeps only the ids the topology has.
 */
export const getLinkedNodes = (details: Record<string, unknown> | undefined): string[] => {
  const linked = details?.linked_feature_ids;
  if (!Array.isArray(linked)) {
    return [];
  }
  return linked.filter((id): id is string => typeof id === 'string' && id !== '');
};
