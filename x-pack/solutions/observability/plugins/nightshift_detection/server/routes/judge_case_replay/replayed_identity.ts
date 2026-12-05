/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { DetectionSignal } from '../../../common/detection_signal';
import type { IdentityReplay } from '../../../common/judge_case_replay';
import { resolveIdentity } from '../../lib/triage/identity/resolve_identity';

// TEMPORARY (#2080): no events working set exists yet, so `resolveIdentity` runs with no events.
export const getReplayedIdentity = (signal: DetectionSignal): IdentityReplay => {
  const { strategy, source_id: sourceId, fingerprint, role, value } = signal.data;
  return {
    series: {
      group_hash: signal.group_hash,
      strategy,
      source_id: sourceId,
      fingerprint,
      status: signal.status,
      role,
      value,
    },
    result: resolveIdentity({ signal, events: [] }),
  };
};
