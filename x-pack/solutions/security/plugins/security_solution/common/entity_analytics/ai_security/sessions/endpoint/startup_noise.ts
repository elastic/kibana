/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { ProcessRecord } from '../../activity/types';

/**
 * Commands the agents run for themselves at start-up and before each shell tool call (lab,
 * plan.md). Markers only match start-up scripts, never the `eval '<command>'` wrapper a tool call
 * runs in, because a setup process hides its whole subtree. The lab saw the same noise from Claude
 * Code and Cursor, so both adapters use it.
 */
export const SETUP_PROCESS_NAMES: ReadonlySet<string> = new Set([
  'env',
  'uname',
  'awk',
  'id',
  'hostnamectl',
  'locale',
  'dirname',
  'which',
  'tr',
]);

/** The agent's own git calls pass this as one argument. */
export const SETUP_ARG_MARKER = 'core.hooksPath=/dev/null';

export const SETUP_COMMAND_MARKERS: readonly string[] = [
  SETUP_ARG_MARKER,
  'SNAPSHOT_FILE=',
  '/usr/libexec/grepconf.sh',
  'GREP_COLORS',
  'grep -E "code|cursor',
  'grep -E code|cursor',
  '/etc/debuginfod',
];

export const isSetupProcess = (process: ProcessRecord): boolean => {
  if (!process.isDescendant) return false;
  if (process.name && SETUP_PROCESS_NAMES.has(process.name)) return true;
  const text = process.commandLine ?? process.unorderedArgs.join(' ');
  return text !== '' && SETUP_COMMAND_MARKERS.some((marker) => text.includes(marker));
};

/** Shells and runtimes between an agent and what it ran. They aren't commands of their own. */
export const WRAPPER_NAMES: ReadonlySet<string> = new Set([
  'bash',
  'sh',
  'zsh',
  'dash',
  'fish',
  'node',
  'claude',
  'cursor-agent',
  'cmd.exe',
  'powershell.exe',
  'pwsh',
  'pwsh.exe',
]);
