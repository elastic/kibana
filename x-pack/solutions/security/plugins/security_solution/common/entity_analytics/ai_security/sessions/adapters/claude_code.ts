/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { hasPermissionBypass, parseHeadlessPrompt } from '../../activity/session_rules';
import { isSetupProcess, WRAPPER_NAMES } from './startup_noise';
import type { TelemetryEvent, TelemetrySummary, VendorAdapter } from './types';

/** The mode Claude Code reports when its permission prompts are off. */
const BYPASS_MODE = 'bypassPermissions';

const commandName = (commandLine: string): string | undefined =>
  commandLine.trim().split(/\s+/)[0]?.split('/').pop();

const summariseTelemetry = (events: readonly TelemetryEvent[]): TelemetrySummary => {
  const toolResults = events.filter(({ eventName }) => eventName === 'tool_result');
  const requests = events.filter(({ eventName }) => eventName === 'api_request');
  return {
    prompts: events.filter(({ eventName }) => eventName === 'user_prompt').length,
    toolCalls: toolResults.length,
    commands: toolResults.flatMap(({ toolName, commandLine }) =>
      toolName === 'Bash' && commandLine ? [commandLine] : []
    ),
    permissionPromptsOff: events.some(
      ({ eventName, toMode }) => eventName === 'permission_mode_changed' && toMode === BYPASS_MODE
    ),
    // Prompt text is sent only when the customer turned `OTEL_LOG_USER_PROMPTS` on.
    firstPrompt: events.find(
      ({ eventName, promptText }) => eventName === 'user_prompt' && promptText
    )?.promptText,
    requests: requests.length,
    models: [...new Set(requests.flatMap(({ model }) => model ?? []))],
    inputTokens: requests.reduce((sum, { inputTokens }) => sum + (inputTokens ?? 0), 0),
    outputTokens: requests.reduce((sum, { outputTokens }) => sum + (outputTokens ?? 0), 0),
  };
};

export const claudeCodeAdapter: VendorAdapter & {
  readonly commandName: (commandLine: string) => string | undefined;
} = {
  name: 'claude_code',
  // Defend maps `process.ai_agent.session_id` for Claude Code, which is the ID its telemetry carries.
  hasDefendSessionId: true,
  isHeadless: (root) => parseHeadlessPrompt(root.args, root.commandLine).isHeadless,
  hasPermissionPromptsOff: (root) => hasPermissionBypass('claude_code', root),
  isStartupNoise: isSetupProcess,
  isWrapper: ({ name }) => !!name && WRAPPER_NAMES.has(name.toLowerCase()),
  summariseTelemetry,
  commandName,
};
