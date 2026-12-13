/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { z, lazySchema } from '@kbn/zod/v4';
import { ToolType } from '@kbn/agent-builder-common';
import { ToolResultType } from '@kbn/agent-builder-common/tools/tool_result';
import type { BuiltinToolDefinition } from '@kbn/agent-builder-server';
import {
  CONTEXT_LINES,
  MAX_RETURNED_SESSIONS,
  searchAgentSessions,
} from '../../agent_sessions/search';
import { resolveSessionRunner } from '../../agent_sessions/resolve_runner';
import type { NightshiftSandboxStart } from '../../sandbox_audit';

export const TRACE_GREP_TOOL_ID = 'nightshift_trace_grep';

const MIN_TERM_LENGTH = 3;
const MAX_TERM_LENGTH = 200;
const MAX_TERMS = 20;

const traceGrepSchema = lazySchema(() =>
  z.object({
    terms: z
      .array(z.string().min(MIN_TERM_LENGTH).max(MAX_TERM_LENGTH))
      .min(1)
      .max(MAX_TERMS)
      .describe(
        `Literal strings to find, matched case-insensitively anywhere in a line. Each term needs at least ${MIN_TERM_LENGTH} characters.`
      ),
    max_traces: z
      .number()
      .int()
      .min(1)
      .max(MAX_RETURNED_SESSIONS)
      .optional()
      .describe(`Maximum number of traces to return. Defaults to ${MAX_RETURNED_SESSIONS}.`),
  })
);

export const createTraceGrepTool = ({
  getSandboxStart,
}: {
  getSandboxStart: () => NightshiftSandboxStart | undefined;
}): BuiltinToolDefinition<typeof traceGrepSchema> => ({
  id: TRACE_GREP_TOOL_ID,
  type: ToolType.builtin,
  description: `Grep raw agent traces. Every recorded agent run is a text file with one line per message ('[AI|Human|Tool] Message: <text>': user messages, model replies, tool calls and tool results). Searches those files for literal strings and returns the best matching runs first. A run ranks higher the more of your terms it contains. For each run you get the file path, its session_id (the trace id), the line that matches the most terms, and ${CONTEXT_LINES} lines on each side of it, so you can check that the run is about the same thing.

Use distinctive literals (identifiers, service names, error strings, numbers) rather than whole sentences: the text you search for was usually paraphrased or only partly present in the trace. Pass several terms at once; search again with different terms when results look weak. At most ${MAX_RETURNED_SESSIONS} traces are returned.`,
  tags: ['investigation'],
  schema: traceGrepSchema,
  annotations: {
    title: 'Trace grep',
    readOnlyHint: true,
    destructiveHint: false,
    idempotentHint: true,
    openWorldHint: false,
  },
  excludeFromMcp: true,
  handler: async ({ terms, max_traces: maxTraces }, context) => {
    const resolved = resolveSessionRunner(context, getSandboxStart);
    if ('error' in resolved) {
      return { results: [{ type: ToolResultType.error, data: { message: resolved.error } }] };
    }
    const data = await searchAgentSessions({
      ...resolved,
      terms,
      limit: maxTraces ?? MAX_RETURNED_SESSIONS,
      contextLines: CONTEXT_LINES,
    });
    return { results: [{ type: ToolResultType.other, data }] };
  },
});
