/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { firstString } from '../utils';

const MAX_EVIDENCE_LENGTH = 160;

const excerpt = (text: string): string =>
  text.length > MAX_EVIDENCE_LENGTH ? `${text.slice(0, MAX_EVIDENCE_LENGTH)}…` : text;

/**
 * What matched, read from the alert's source event in Claude Code telemetry: the command a Bash
 * tool call ran, an excerpt of the prompt, the mode a session changed to, or the MCP server.
 */
export const toTelemetryEvidence = (row: Record<string, unknown>): string | undefined => {
  const command = firstString(row['process.command_line']);
  const prompt = firstString(row['claude_code.events.prompt_text']);
  const toMode = firstString(row['claude_code.events.to_mode']);
  const server = firstString(row['claude_code.events.server_name']);
  switch (firstString(row['claude_code.events.event.name'])) {
    case 'tool_result':
    case 'tool_decision':
      return command && excerpt(command);
    case 'user_prompt':
      return prompt && excerpt(prompt);
    case 'permission_mode_changed': {
      const fromMode = firstString(row['claude_code.events.from_mode']);
      return toMode && (fromMode ? `${fromMode} → ${toMode}` : toMode);
    }
    case 'mcp_server_connection':
      return server;
    default:
      return command ? excerpt(command) : prompt ? excerpt(prompt) : (toMode ?? server);
  }
};

/** What matched on a Defend alert: the command line of the alerting process. */
export const toDefendEvidence = (row: Record<string, unknown>): string | undefined => {
  const command = firstString(row.command);
  return command && excerpt(command);
};
