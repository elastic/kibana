/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { JoinMember, JoinSignal } from '../../../../common/join_candidates';

/** The sorted, distinct topology nodes a signal or member is about: its `nodes` plus a service entity's name. */
export const getNodes = ({
  entity,
  nodes,
}: Pick<JoinSignal | JoinMember, 'entity' | 'nodes'>): string[] => {
  const names = [...(nodes ?? []), ...(entity.type === 'service' ? [entity.name] : [])];
  return [...new Set(names)].sort();
};

/** The string ids in `details.linked_feature_ids`; they are feature ids, so the caller keeps only those the topology has. */
export const getLinkedNodes = (details: Record<string, unknown> | undefined): string[] => {
  const linked = details?.linked_feature_ids;
  if (!Array.isArray(linked)) {
    return [];
  }
  return linked.filter((id): id is string => typeof id === 'string' && id !== '');
};
