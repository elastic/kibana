/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

/**
 * The one list of AI agent names on a device. An endpoint agent's ID is built from its name, so
 * every source that can name one has to spell it the same way, or one agent on one machine
 * becomes two entities.
 *
 * Elastic Defend's `process.ai_agent.name` is the canonical spelling: its schema documents it as
 * the canonical name of the agent, and keeping its values unchanged keeps every ID it has already
 * produced. Other sources map onto it here. Add a source's spellings before it can create agents,
 * because a spelling mapped later leaves the entity already created under the raw name.
 */
export const AI_AGENT_CANONICAL_NAMES = [
  'claude_code',
  'codex',
  'copilot',
  'cursor',
  'gemini_cli',
  'ollama',
] as const;

export type AiAgentCanonicalName = (typeof AI_AGENT_CANONICAL_NAMES)[number];

/**
 * `service.name` values in an agent's own OpenTelemetry telemetry, mapped to the canonical name.
 * Only spellings of the same product belong here: Claude's desktop app (`claude-code-desktop`) is
 * a separate agent, and stays unmapped until we have seen what Defend calls its process.
 */
export const AI_AGENT_TELEMETRY_SERVICE_NAMES: Readonly<Record<string, AiAgentCanonicalName>> = {
  'claude-code': 'claude_code',
};
