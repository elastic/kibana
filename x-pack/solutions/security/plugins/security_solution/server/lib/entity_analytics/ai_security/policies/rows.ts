/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type {
  PolicySourceId,
  AiPolicyId,
} from '../../../../../common/entity_analytics/ai_security/policies/policy_definitions';
import type {
  PolicyEvaluation,
  PolicyFinding,
  PolicyPreviewAction,
  SourceRecordRef,
} from '../../../../../common/entity_analytics/ai_security/policies/policy_types';
import { getPolicyRuleId } from '../../../../../common/entity_analytics/ai_security/policies/policy_definitions';

type Row = Record<string, unknown>;

export const str = (value: unknown): string | undefined => {
  const single = Array.isArray(value) ? value[0] : value;
  return typeof single === 'string' && single !== '' ? single : undefined;
};

/** The source time: ES|QL gives ISO text, and a rule event's `data` gives epoch milliseconds. */
export const toIso = (value: unknown): string | undefined => {
  const single = Array.isArray(value) ? value[0] : value;
  if (typeof single === 'number' && Number.isFinite(single)) return new Date(single).toISOString();
  if (typeof single === 'string' && single !== '') {
    const parsed = Date.parse(single);
    return Number.isNaN(parsed) ? undefined : new Date(parsed).toISOString();
  }
  return undefined;
};

/** What a rule row or a rule event's `data` says about the action: the same columns either way. */
export const toActionFields = (row: Row) => {
  const index = str(row._index);
  const id = str(row._id);
  const sourceRef: SourceRecordRef | undefined = index && id ? { index, id } : undefined;
  return {
    actionKey: str(row.action_key) ?? '',
    source: (str(row.source) ?? 'endpoint') as PolicySourceId,
    sourceRef,
    time: toIso(row['@timestamp']),
    conversationId: str(row['claude_code.events.session.id']) ?? str(row.run_id),
    callId: str(row['gen_ai.tool.call.id']),
    toolName: str(row['gen_ai.tool.name']),
    outcome: str(row['event.outcome']),
    account: str(row['user.email']) ?? str(row['process.ai_agent.email']),
    domain: str(row.domain),
    connectorAction: str(row.connector_action),
    mcpServer: str(row.mcp_server),
    ...(row.is_mock === true && { isMock: true }),
    tool: str(row.tool) ?? str(row['event.module']) ?? str(row['process.ai_agent.name']),
    hostId: str(row['host.id']),
    hostName: str(row['host.name']),
    osUser: str(row.os_user) ?? str(row['user.name']),
    processEntityId: str(row['process.entity_id']),
    executable: str(row['process.executable']),
    commandLine: str(row['process.command_line']),
  };
};

export const toPreviewAction = (row: Row): PolicyPreviewAction => {
  const { hostId, processEntityId, executable, commandLine, ...fields } = toActionFields(row);
  return { ...fields, evaluation: str(row.evaluation) as PolicyEvaluation };
};

export const toFinding = ({
  policyId,
  spaceId,
  row,
  revision,
  latestRevision,
  evaluations,
  groupHash,
  stillMatches,
}: {
  policyId: AiPolicyId;
  spaceId: string;
  row: Row;
  revision: number;
  latestRevision: number;
  evaluations: number;
  groupHash: string;
  stillMatches: boolean;
}): PolicyFinding => ({
  policyId,
  ruleId: getPolicyRuleId(policyId, spaceId),
  revision,
  latestRevision,
  evaluations,
  groupHash,
  stillMatches,
  ...toActionFields(row),
});
