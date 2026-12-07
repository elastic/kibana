/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { getEvidenceAsset } from '../../../../../common/entity_analytics/ai_security/groups/asset_evidence';
import type { PolicyFinding } from '../../../../../common/entity_analytics/ai_security/policies/policy_types';
import type { ReviewAlert } from '../../../../entity_analytics/components/ai_security/sessions/build_session_list';
import type { SessionRecord } from '../../../../entity_analytics/components/ai_security/sessions/session_records';

interface SessionEvidence {
  alerts: ReviewAlert[];
  findings: PolicyFinding[];
}

export const getSessionEvidence = (
  assetKey: string,
  records: readonly SessionRecord[],
  alerts: readonly ReviewAlert[],
  findings: readonly PolicyFinding[]
): Map<SessionRecord, SessionEvidence> => {
  interface IndexedSession {
    assetKey: string;
    sessionId: string;
    hostId?: string;
    evidence: SessionEvidence;
  }
  const index = {
    byConversation: new Map<string, IndexedSession>(),
    byProcess: new Map<string, IndexedSession>(),
  };
  const byRecord = new Map<SessionRecord, SessionEvidence>();
  for (const record of records) {
    const evidence: SessionEvidence = { alerts: [], findings: [] };
    const session = { assetKey, sessionId: record.id, hostId: record.hostId, evidence };
    byRecord.set(record, evidence);
    if (record.vendorSessionId) index.byConversation.set(record.vendorSessionId, session);
    if (record.processEntityId) index.byProcess.set(record.processEntityId, session);
  }
  for (const alert of alerts) {
    const match = getEvidenceAsset(alert, index);
    if (match?.assetKey === assetKey) match.evidence.alerts.push(alert);
  }
  for (const finding of findings) {
    const match = getEvidenceAsset(finding, index);
    if (match?.assetKey === assetKey) match.evidence.findings.push(finding);
  }
  return byRecord;
};
