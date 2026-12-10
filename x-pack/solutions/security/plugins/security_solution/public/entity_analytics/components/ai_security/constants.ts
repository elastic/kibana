/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

/** Path of the AI security page, under the Security app. Proof of concept, behind `entityAnalyticsAiSecurityPoc`. */
export const AI_SECURITY_PATH = '/ai_security' as const;

export const AI_SECURITY_SCOPE_ID = 'entity-analytics-ai-security';

/**
 * Source data streams for one namespace. The PoC treats the space ID as the namespace, so a space
 * reads only its own events, as the Entity Store and alerts reads already do. The wildcard also
 * reads the spike spaces' Defend streams, `logs-endpointspike.*`, which keep the demo's rules off them.
 */
export const getEndpointProcessIndex = (namespace: string): string =>
  `logs-endpoint*.events.process-${namespace}`;
export {
  getClaudeCodeOtelIndex,
  getEndpointFileIndex,
  getEndpointNetworkIndex,
} from '../../../../common/entity_analytics/ai_security/activity/constants';

/** Cursor's audit log: sign-ins and admin events per account. It has no sessions, prompts or tool calls. */
export const getCursorAuditIndex = (namespace: string): string => `logs-cursor.audit-${namespace}`;

export const POC_MOCK_TAG = 'poc-mock';

/** Agents read at most this many rows on the page. */
export const AI_AGENTS_MAX_ROWS = 1000;

/** A person's expanded row lists at most this many telemetry sessions, newest first. */
export const PERSON_SESSIONS_MAX_ROWS = 20;

/** The Agent activity tab and the header's session count cover this many days, ending now. */
export const SESSIONS_WINDOW_DAYS = 30;

export const ACTIVITY_MAX_PROCESS_EVENTS = 5000;
export const ACTIVITY_MAX_OTEL_EVENTS = 2000;
export const AGENT_ALERTS_MAX_ROWS = 100;

export const AI_AGENTS_QUERY_KEYS = {
  inventory: 'ai-agents-inventory',
  context: 'ai-agent-context',
  requesterAccounts: 'ai-agents-requester-accounts',
  alerts: 'ai-agent-alerts',
  sessions: 'ai-agent-sessions',
  sessionDetail: 'ai-agent-session-detail',
  sessionCommands: 'ai-agent-session-commands',
  rulePhrases: 'ai-agent-rule-phrases',
  agentSessionStats: 'ai-agent-agent-session-stats',
  sessionList: 'ai-agent-session-list',
  agentSessionList: 'ai-agent-agent-session-list',
  sessionAlerts: 'ai-agent-session-alerts',
  detections: 'ai-agent-detections',
  sourceData: 'ai-agent-source-data',
  policies: 'ai-agent-policies',
  policyFindings: 'ai-agent-policy-findings',
  policyWatchlist: 'ai-agent-policy-watchlist',
  policyCoverage: 'ai-agent-policy-coverage',
  policyRecord: 'ai-agent-policy-record',
  evidenceRecord: 'ai-agent-evidence-record',
  policyRevision: 'ai-agent-policy-revision',
  aiToolSessions: 'ai-tool-sessions',
  personAccounts: 'ai-tool-person-accounts',
  riskInputIds: 'ai-tool-risk-input-ids',
} as const;
