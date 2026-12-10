/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { PolicyFinding } from '../policies/policy_types';

export interface EvidenceSession {
  readonly sessionId: string;
  readonly assetKey?: string;
  readonly hostId?: string;
}
export interface AssetEvidenceIndex<T extends EvidenceSession = EvidenceSession> {
  byConversation: ReadonlyMap<string, T>;
  byProcess: ReadonlyMap<string, T>;
}
export interface AlertEvidence {
  sessionId?: string;
  processEntityId?: string;
  parentEntityId?: string;
  ancestry: readonly string[];
}

/** Resolve evidence to its session and inventory row using only identities recorded by its source. */
export const getEvidenceAsset = <T extends EvidenceSession>(
  evidence:
    | Pick<PolicyFinding, 'actionKey' | 'conversationId' | 'processEntityId' | 'hostId'>
    | AlertEvidence,
  index: AssetEvidenceIndex<T>
): T | undefined => {
  if ('actionKey' in evidence) {
    if (evidence.conversationId) return index.byConversation.get(evidence.conversationId);
    const match = evidence.processEntityId
      ? index.byProcess.get(evidence.processEntityId)
      : undefined;
    return match && (!evidence.hostId || evidence.hostId === match.hostId) ? match : undefined;
  }
  const conversation = evidence.sessionId && index.byConversation.get(evidence.sessionId);
  if (conversation) return conversation;
  for (const id of [evidence.processEntityId, evidence.parentEntityId, ...evidence.ancestry]) {
    const launch = id && index.byProcess.get(id);
    if (launch) return launch;
  }
};
