/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { SessionKind, SessionSource } from './session_summary';

/**
 * What one source supplies and what it cannot, as its reader declares it. The Sources view shows
 * this beside what the source last sent, so a missing field reads as "this source cannot say" and
 * never as zero or false. A fixture supplies a shape, and a provider may not send the field.
 */
export interface SourceCapabilities {
  readonly source: SessionSource;
  readonly label: string;
  /** What one group of this source is, in the source's own unit. */
  readonly unit: SessionKind | 'audit_event';
  readonly supplies: readonly string[];
  readonly cannot: readonly string[];
}

export const SOURCE_CAPABILITIES: Readonly<Record<SessionSource, SourceCapabilities>> = {
  endpoint: {
    source: 'endpoint',
    label: 'Elastic Defend',
    unit: 'endpoint_launch',
    supplies: [
      'Process launches and commands',
      'Machine and local account',
      'Launch mode',
      'Process exit code',
    ],
    cannot: ['Prompt', 'Model', 'What a tool reported'],
  },
  claude_code: {
    source: 'claude_code',
    label: 'Claude Code',
    unit: 'conversation',
    supplies: [
      'Conversation',
      'Tool calls and what each reported',
      'Account email',
      'Prompt, when its capture is on',
      'Model and tokens',
    ],
    cannot: ['Machine (Elastic Defend adds it)', 'Cost', 'Effect of a call on its target'],
  },
  cursor: {
    source: 'cursor',
    label: 'Cursor',
    unit: 'audit_event',
    supplies: ['Sign-ins and admin events per account'],
    cannot: ['Sessions', 'Tool calls', 'Prompts'],
  },
  agent_builder: {
    source: 'agent_builder',
    label: 'Agent Builder',
    unit: 'conversation',
    supplies: [
      'Conversation or agent run',
      'Tools that ran',
      'Model and tokens',
      'Requester, when the trace records a name',
    ],
    cannot: ['Requester in a default trace (a hash)', 'Creator', 'Configured tools'],
  },
  claude_desktop: {
    source: 'claude_desktop',
    label: 'Claude Desktop',
    unit: 'mcp_connection',
    supplies: ['MCP connections and the tools called through them'],
    cannot: ['Prompt', 'Requester', 'Model'],
  },
  google_adk: {
    source: 'google_adk',
    label: 'Google ADK',
    unit: 'agent_run',
    supplies: ['Agent runs', 'Authenticated requester', 'Executing service account', 'Tool calls'],
    cannot: ['Tokens', 'Creator'],
  },
  chatgpt_enterprise: {
    source: 'chatgpt_enterprise',
    label: 'ChatGPT Enterprise',
    unit: 'agent_run',
    supplies: [
      'Agent runs',
      'Workspace account',
      'Connector calls',
      'First prompt, when the log carries it',
    ],
    cannot: [
      'Machine',
      'Model and tokens',
      'Whether the user was authenticated beyond the workspace login',
    ],
  },
  codex: {
    source: 'codex',
    label: 'Codex',
    unit: 'conversation',
    supplies: ['Local sessions', 'Tool calls', 'Session creator'],
    cannot: ['Requester', 'Tokens', 'Prompts unless content capture is on'],
  },
};

export const SOURCE_ORDER: readonly SessionSource[] = [
  'endpoint',
  'claude_code',
  'cursor',
  'agent_builder',
  'claude_desktop',
  'google_adk',
  'codex',
  'chatgpt_enterprise',
];
