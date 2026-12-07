/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { SlashCommand } from './types';

export interface ParsedSlashCommand {
  readonly command: SlashCommand;
  readonly args: string;
}

// Matches a leading `/command` with optional whitespace-separated arguments (including multiline):
// - "/thread"                -> name: "thread", args: undefined
// - "/thread dig into this"  -> name: "thread", args: "dig into this"
// - "/thread line 1\nline 2" -> name: "thread", args: "line 1\nline 2"
const SLASH_COMMAND_PATTERN = /^\/(\S+)(?:\s+([\s\S]*))?$/;

/**
 * Finds the slash command a message starts with.
 *
 * @param content - The serialized composer content.
 * @param commands - The commands that can be invoked.
 * @returns The matched command and its arguments, or `undefined` when the message is not a command.
 */
export const parseSlashCommand = (
  content: string,
  commands: readonly SlashCommand[]
): ParsedSlashCommand | undefined => {
  const match = SLASH_COMMAND_PATTERN.exec(content.trimStart());
  if (!match) {
    return undefined;
  }
  const [, typedName, args = ''] = match;
  const name = typedName.toLowerCase();
  const command = commands.find((candidate) => candidate.name === name);
  return command ? { command, args: args.trim() } : undefined;
};
