/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { NormalisedGroup } from './types';

/** One Claude Code OpenTelemetry event of a session, as the reader keeps it. Its raw type is its own. */
export interface ClaudeCodeEvent {
  readonly id?: string;
  readonly index?: string;
  readonly timestamp: string;
  readonly sessionId: string;
  readonly eventName?: string;
  readonly toolName?: string;
  readonly commandLine?: string;
  readonly toMode?: string;
  readonly email?: string;
  readonly organizationId?: string;
  /** The prompt as the vendor sent it. Absent unless the customer turned prompt logging on. */
  readonly promptText?: string;
  readonly model?: string;
  readonly inputTokens?: number;
  readonly outputTokens?: number;
}

/** The mode Claude Code reports when its permission prompts are off. */
const BYPASS_MODE = 'bypassPermissions';

const first = <T>(values: ReadonlyArray<T | undefined>): T | undefined =>
  values.find((value): value is T => value !== undefined);

/**
 * A Claude Code session, from its events. The stream reports user prompts, tool results and API
 * requests, so their counts are observations. It reports a permission mode only when the mode
 * changes, so permission prompts are called off when it said so and are left out otherwise.
 */
export const normaliseClaudeCodeSession = (
  events: readonly ClaudeCodeEvent[]
): NormalisedGroup | undefined => {
  const sorted = [...events].sort((a, b) => a.timestamp.localeCompare(b.timestamp));
  const root = sorted[0];
  if (!root) return undefined;
  const toolResults = sorted.filter(({ eventName }) => eventName === 'tool_result');
  const requests = sorted.filter(({ eventName }) => eventName === 'api_request');
  const commands = toolResults.flatMap(({ toolName, commandLine }) =>
    toolName === 'Bash' && commandLine ? [commandLine] : []
  );
  const toolNames = [...new Set(toolResults.flatMap(({ toolName }) => toolName ?? []))];
  const models = [...new Set(requests.flatMap(({ model }) => model ?? []))];
  const bypass = sorted.some(
    ({ eventName, toMode }) => eventName === 'permission_mode_changed' && toMode === BYPASS_MODE
  );
  const requesterEmail = first(sorted.map(({ email }) => email));
  const tenantId = first(sorted.map(({ organizationId }) => organizationId));
  // Prompt text is sent only when the customer turned `OTEL_LOG_USER_PROMPTS` on.
  const firstPrompt = sorted.find(
    ({ eventName, promptText }) => eventName === 'user_prompt' && promptText
  )?.promptText;
  return {
    source: 'claude_code',
    kind: 'conversation',
    toolName: 'claude_code',
    nativeId: root.sessionId,
    // Defend carries the session ID this telemetry carries, so a launch of the tool joins it exactly.
    endpointLink: { agentName: 'claude_code' },
    ...(root.id && root.index && { rootRef: { index: root.index, id: root.id } }),
    facts: {
      start: root.timestamp,
      end: sorted[sorted.length - 1].timestamp,
      ...(requesterEmail && { requesterEmail }),
      ...(tenantId && { tenantId }),
      prompts: sorted.filter(({ eventName }) => eventName === 'user_prompt').length,
      toolCalls: toolResults.length,
      ...(toolNames.length > 0 && { toolNames }),
      ...(commands.length > 0 && { commands }),
      ...(firstPrompt && { firstPrompt }),
      ...(bypass && { permissionPromptsOff: true }),
      ...(requests.length > 0 && {
        requests: requests.length,
        ...(models.length > 0 && { models }),
        inputTokens: requests.reduce((sum, { inputTokens }) => sum + (inputTokens ?? 0), 0),
        outputTokens: requests.reduce((sum, { outputTokens }) => sum + (outputTokens ?? 0), 0),
      }),
    },
  };
};
