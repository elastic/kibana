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
import { quoteShell } from '../../agent_sessions/search';
import { resolveSessionRunner } from '../../agent_sessions/resolve_runner';
import type { NightshiftSandboxStart } from '../../sandbox_audit';

export const READ_PAST_SESSION_TOOL_ID = 'nightshift_read_past_session';

export const MAX_READ_LINES = 40;
export const MAX_READ_CHARS = 24_000;

const SESSION_FILE = /^[0-9a-f]{32}\.txt$/;

const readSchema = lazySchema(() =>
  z.object({
    file_path: z
      .string()
      .min(1)
      .max(500)
      .describe('A file_path returned by nightshift_recall_past_sessions.'),
    from_line: z.number().int().min(1).describe('First line to read (1-based).'),
    to_line: z
      .number()
      .int()
      .min(1)
      .optional()
      .describe(
        `Last line to read. At most ${MAX_READ_LINES} lines are read. Defaults to from_line.`
      ),
  })
);

export const createReadPastSessionTool = ({
  getSandboxStart,
}: {
  getSandboxStart: () => NightshiftSandboxStart | undefined;
}): BuiltinToolDefinition<typeof readSchema> => ({
  id: READ_PAST_SESSION_TOOL_ID,
  type: ToolType.builtin,
  description: `Read lines of a past session file returned by nightshift_recall_past_sessions. Each line is one message of that session ('[AI|Human|Tool] Message: <text>'), so a range of lines is the conversation around a match. Reads at most ${MAX_READ_LINES} lines and ${MAX_READ_CHARS} characters per call; ask for a narrower range when the output is cut.`,
  tags: ['assistant', 'memory'],
  schema: readSchema,
  annotations: {
    title: 'Read past session',
    readOnlyHint: true,
    destructiveHint: false,
    idempotentHint: true,
    openWorldHint: false,
  },
  excludeFromMcp: true,
  handler: async ({ file_path: filePath, from_line: fromLine, to_line: toLine }, context) => {
    const resolved = resolveSessionRunner(context, getSandboxStart);
    if ('error' in resolved) {
      return { results: [{ type: ToolResultType.error, data: { message: resolved.error } }] };
    }
    const { runner, dir } = resolved;
    const name = filePath.slice(filePath.lastIndexOf('/') + 1);
    if (filePath !== `${dir}/${name}` || !SESSION_FILE.test(name)) {
      return {
        results: [
          {
            type: ToolResultType.error,
            data: { message: `Only session files in ${dir} can be read, as returned by recall.` },
          },
        ],
      };
    }
    const last = Math.min(Math.max(toLine ?? fromLine, fromLine), fromLine + MAX_READ_LINES - 1);
    const { stdout, exitCode } = await runner(
      `sed -n ${quoteShell(`${fromLine},${last}p`)} ${quoteShell(filePath)}`
    );
    if (exitCode !== 0) {
      return {
        results: [
          { type: ToolResultType.error, data: { message: 'The session file could not be read.' } },
        ],
      };
    }
    let remaining = MAX_READ_CHARS;
    let truncated = false;
    const lines: Array<{ line: number; text: string }> = [];
    const rows = stdout.split('\n');
    if (rows[rows.length - 1] === '') rows.pop();
    for (const [index, text] of rows.entries()) {
      if (remaining <= 0) {
        truncated = true;
        break;
      }
      const kept = text.slice(0, remaining);
      truncated = truncated || kept.length < text.length;
      remaining -= kept.length;
      lines.push({ line: fromLine + index, text: kept });
    }
    return {
      results: [
        {
          type: ToolResultType.other,
          data: {
            file_path: filePath,
            from_line: fromLine,
            to_line: lines.length > 0 ? lines[lines.length - 1].line : fromLine,
            lines,
            ...(truncated
              ? { truncated: 'Output cut at the size limit. Read a narrower range.' }
              : {}),
          },
        },
      ],
    };
  },
});
