/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { DetectionSignal } from '../../../common/detection_signal';
import type { SignalEvidenceRef } from './detection_case_builder';
import { SIGNAL_EVIDENCE_ID } from './constants';
import type { TriagerCase } from './triager_case_types';

export const toSignalRef = ({ group_hash: caseId, data }: DetectionSignal): SignalEvidenceRef => ({
  caseId,
  strategy: data.strategy,
  strategyVersion: data.strategy_version,
  fingerprint: data.fingerprint,
  source_id: data.source_id,
  bucketStart: data.bucket_start,
});

/** Resolves the first member for each evidence ID the case reads. */
export function getMemberSignalRefs(
  { candidates, closed_event: closedEvent }: TriagerCase,
  findRef: (eventId: string, groupHash: string) => SignalEvidenceRef | undefined
): SignalEvidenceRef[] {
  const events = (candidates ?? []).map(({ event }) => event);
  if (closedEvent) {
    events.push(closedEvent);
  }

  // The first member with an evidence ID supplied its query. Later members may share that query.
  const seen = new Set([SIGNAL_EVIDENCE_ID]);
  const members = new Set<SignalEvidenceRef>();
  for (const event of events) {
    for (const { evidence_id: evidenceId, group_hash: groupHash } of event.members) {
      if (seen.has(evidenceId)) {
        continue;
      }
      const ref = findRef(event.id, groupHash);
      if (!ref) {
        throw new Error(`Missing member signal reference for ${groupHash}`);
      }
      seen.add(evidenceId);
      members.add(ref);
    }
  }
  return [...members];
}
