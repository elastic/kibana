/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { DetectionSignal } from '../../../../common/detection_signal';
import type { JoinMember, JoinSignal } from '../../../../common/join_candidates';
import type { NodesByGroup } from './resolve_nodes';

/** A signal as join scoring reads it: its source, entity, resolved nodes and bucket end. */
export const toJoinSignal = (
  { data, group_hash: groupHash }: DetectionSignal,
  nodes: NodesByGroup
): JoinSignal => ({
  source_id: data.source_id ?? '',
  entity: data.entity,
  nodes: nodes.get(groupHash) ?? [],
  bucket_end: data.bucket_end,
});

/** A signal as a member of an open event, last seen in its own bucket. */
export const toJoinMember = (
  { data, group_hash: groupHash }: DetectionSignal,
  nodes: NodesByGroup
): JoinMember => ({
  source_id: data.source_id ?? '',
  entity: data.entity,
  nodes: nodes.get(groupHash) ?? [],
  last_seen: data.bucket_end,
});
