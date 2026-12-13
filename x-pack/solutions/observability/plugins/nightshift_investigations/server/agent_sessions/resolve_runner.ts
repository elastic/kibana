/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { ToolHandlerContext } from '@kbn/agent-builder-server';
import { AGENT_SESSIONS_DIR } from '../../common/agent_sessions';
import type { NightshiftSandboxStart } from '../sandbox_audit';
import { getConversationId, getSandboxCaller } from '../tools/sandbox_bash/tool_utils';
import { createLocalCommandRunner, createSandboxCommandRunner } from './search';
import type { CommandRunner } from './search';

/**
 * Where the session files are searched. The recall agent evaluated on its own sets
 * `NIGHTSHIFT_TRACE_GREP_DIR` to a local directory of session files and searches the local file
 * system. Everywhere else, including every other eval, the files are in the sandbox workspace.
 */
export const resolveSessionRunner = (
  context: Pick<ToolHandlerContext, 'request' | 'runContext' | 'callContext'>,
  getSandboxStart: () => NightshiftSandboxStart | undefined
): { runner: CommandRunner; dir: string } | { error: string } => {
  const localDir = process.env.NIGHTSHIFT_TRACE_GREP_DIR;
  if (localDir) {
    return { runner: createLocalCommandRunner(), dir: localDir };
  }
  const conversationId = getConversationId(context);
  if (!conversationId) {
    return { error: 'No conversation context available.' };
  }
  const sandboxStart = getSandboxStart();
  if (!sandboxStart) {
    return { error: 'Sandbox is not available.' };
  }
  try {
    const session = sandboxStart.getSession(
      context.request,
      conversationId,
      getSandboxCaller(context)
    );
    return { runner: createSandboxCommandRunner(session), dir: AGENT_SESSIONS_DIR };
  } catch (error) {
    return { error: error instanceof Error ? error.message : 'Sandbox is not available.' };
  }
};
