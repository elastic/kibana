/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { hasPermissionBypass, parseHeadlessPrompt } from '../../activity/session_rules';
import type { ProcessRecord } from '../../activity/types';
import { isSetupProcess, WRAPPER_NAMES } from './startup_noise';

/**
 * What Endpoint's process join needs to know about one tool: how to read its launch and which
 * processes are the tool's own noise. This is process knowledge only. What a tool's telemetry says
 * belongs to that telemetry's reader.
 */
export interface ToolProcessRules {
  /** The value of `process.ai_agent.name`. */
  readonly name: string;
  /** The agent's launch was headless, as in `claude -p`. */
  isHeadless: (root: ProcessRecord) => boolean;
  /** The agent's launch skipped its permission prompts. */
  hasPermissionPromptsOff: (root: ProcessRecord) => boolean;
  /** A command the tool runs for itself at start-up or around a tool call, not one the user's work ran. */
  isStartupNoise: (process: ProcessRecord) => boolean;
  /** A shell or runtime between the tool and what it ran, which isn't a command of its own. */
  isWrapper: (process: ProcessRecord) => boolean;
  /** The command's name, from a command line. */
  commandName: (commandLine: string) => string | undefined;
}

const firstWord = (commandLine: string): string | undefined =>
  commandLine.trim().split(/\s+/)[0]?.split('/').pop();

const rulesFor = (name: string): ToolProcessRules => ({
  name,
  isHeadless: (root) => parseHeadlessPrompt(root.args, root.commandLine).isHeadless,
  hasPermissionPromptsOff: (root) => hasPermissionBypass(name, root),
  isStartupNoise: isSetupProcess,
  isWrapper: ({ name: processName }) =>
    !!processName && WRAPPER_NAMES.has(processName.toLowerCase()),
  commandName: firstWord,
});

/** One entry per tool, by `process.ai_agent.name`. A tool with no entry has no Defend launches. */
export const TOOL_PROCESS_RULES: Readonly<Record<string, ToolProcessRules>> = {
  claude_code: rulesFor('claude_code'),
  cursor: rulesFor('cursor'),
};

export const getToolProcessRules = (name: string): ToolProcessRules | undefined =>
  TOOL_PROCESS_RULES[name];

export {
  isSetupProcess,
  SETUP_ARG_MARKER,
  SETUP_COMMAND_MARKERS,
  SETUP_PROCESS_NAMES,
} from './startup_noise';
