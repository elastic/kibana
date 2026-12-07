/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { POC_MOCK_TAG } from './constants';

/** ES|QL and `_source` return a keyword as a string or an array; this reads either as an array. */
export const toStringArray = (value: unknown): string[] => {
  if (value == null) return [];
  const values = Array.isArray(value) ? value : [value];
  return values.filter((item): item is string => typeof item === 'string' && item !== '');
};

export const firstString = (value: unknown): string | undefined => toStringArray(value)[0];

export const toNumber = (value: unknown): number | undefined => {
  const single = Array.isArray(value) ? value[0] : value;
  if (typeof single === 'number' && Number.isFinite(single)) return single;
  if (typeof single === 'string' && single !== '' && Number.isFinite(Number(single))) {
    return Number(single);
  }
  return undefined;
};

/** Reads a boolean that may be mapped (`true`) or loaded from `_source` as a keyword (`"true"`). */
export const toBoolean = (value: unknown): boolean | undefined => {
  const single = Array.isArray(value) ? value[0] : value;
  if (typeof single === 'boolean') return single;
  if (single === 'true') return true;
  if (single === 'false') return false;
  return undefined;
};

/** The row's `tags` mark it as generated from a published schema rather than collected. */
export const isMockRow = (row: Record<string, unknown>): boolean =>
  toStringArray(row.tags).includes(POC_MOCK_TAG);

const AGENT_DISPLAY_NAMES: Readonly<Record<string, string>> = {
  claude_code: 'Claude Code',
  cursor: 'Cursor',
  agent_builder: 'Agent Builder',
  claude_desktop: 'Claude Desktop',
  google_adk: 'Google ADK',
  codex: 'Codex',
  chatgpt_enterprise: 'ChatGPT Enterprise',
};

/** Product name for `process.ai_agent.name`, falling back to the raw value. */
export const getAgentDisplayName = (agentName: string): string =>
  AGENT_DISPLAY_NAMES[agentName] ?? agentName;

export const isClaudeCode = (agentName: string): boolean => agentName === 'claude_code';

/**
 * The command inside a Claude Code tool shell, which wraps each Bash tool call as
 * `bash -c source <shell snapshot> && ... && eval '<command>' [< /dev/null] && pwd -P >| <cwd file>`.
 * Single quotes in the command are escaped as `'\''` or `'"'"'`, both seen on real data.
 */
export const getToolShellCommand = (commandLine: string | undefined): string | undefined => {
  if (!commandLine?.includes('shell-snapshots')) return undefined;
  const match = commandLine.match(/&& eval '((?:[^']|'\\''|'"'"')*)'/);
  return match?.[1].replace(/'\\''|'"'"'/g, "'");
};

/**
 * A command in the form both sides of a tool call match on. Claude Code drops a leading
 * `cd <working directory> &&` before it runs a command, so the tool call can carry one that the
 * process doesn't.
 */
export const normaliseToolCommand = (command: string | undefined): string | undefined =>
  command
    ?.trim()
    .replace(/^cd\s+(?:'[^']*'|"[^"]*"|\S+)\s*&&\s*/, '')
    .trim();

/** A defined value, for `flatMap`/`filter` chains. */
export const isDefined = <T>(value: T | undefined | null): value is T => value != null;

/** The program and its arguments, without the directory the program was run from: `/opt/x/bin/tool --flag` is `tool --flag`. */
export const shortenCommand = (command: string): string => {
  const trimmed = command.trim();
  const space = trimmed.search(/\s/);
  const program = space === -1 ? trimmed : trimmed.slice(0, space);
  const rest = space === -1 ? '' : trimmed.slice(space);
  const name = program.startsWith('/') ? program.slice(program.lastIndexOf('/') + 1) : program;
  return `${name || program}${rest}`;
};
