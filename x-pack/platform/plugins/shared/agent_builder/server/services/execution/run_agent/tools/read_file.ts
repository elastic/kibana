/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import Path from 'path';
import { z, lazySchema } from '@kbn/zod/v4';
import { ToolType } from '@kbn/agent-builder-common';
import { internalTools } from '@kbn/agent-builder-common/tools';
import { createErrorResult, createOtherResult } from '@kbn/agent-builder-server';
import type { InternalBuiltinToolDefinition } from '@kbn/agent-builder-server/tools';
import {
  estimateTokens,
  truncateTokens,
} from '@kbn/agent-builder-genai-utils/tools/utils/token_count';
import type { IFilesystemService } from '@kbn/agent-builder-server/runner';
import { MOUNT_POINTS } from '../../filesystem/mount_points';

export const isVirtualStorePath = (rawPath: string): boolean => {
  const trimmed = rawPath.trim();
  if (!trimmed.startsWith('/')) {
    return false;
  }
  const normalized = Path.posix.normalize(trimmed);
  return (
    normalized === MOUNT_POINTS.toolCalls ||
    normalized.startsWith(`${MOUNT_POINTS.toolCalls}/`) ||
    normalized === MOUNT_POINTS.skills ||
    normalized.startsWith(`${MOUNT_POINTS.skills}/`)
  );
};

const schema = lazySchema(() =>
  z.object({
    path: z
      .string()
      .describe(
        'Path of the file to read (relative paths resolve under /workspace when available)'
      ),
    start_line: z
      .number()
      .int()
      .min(1)
      .optional()
      .describe('Optional first line to read (1-indexed, inclusive).'),
    end_line: z
      .number()
      .int()
      .min(0)
      .optional()
      .describe('Optional last line to read (1-indexed, inclusive; 0 means end of file).'),
  })
);

const SAFEGUARD_TOKEN_COUNT = 10_000;

export const createReadFileTool = ({
  filesystemService,
}: {
  filesystemService: IFilesystemService;
}): InternalBuiltinToolDefinition<typeof schema> => {
  const hasExternalWorkspace = filesystemService.getExternalWorkspaceFs?.() !== undefined;

  return {
    id: internalTools.readFile,
    description: hasExternalWorkspace
      ? 'Read the content of a file from /workspace, /tool_calls, or /skills. Supports optional 1-indexed start_line/end_line ranges for large files.'
      : 'Read the content of a file from the virtual file system (VFS).',
    type: ToolType.builtin,
    schema,
    tags: ['filesystem'],
    handler: async ({ path, start_line: startLineParam, end_line: endLineParam }, context) => {
      const externalWorkspaceFs = filesystemService.getExternalWorkspaceFs?.();
      let content: string;
      try {
        if (externalWorkspaceFs && !isVirtualStorePath(path)) {
          content = await externalWorkspaceFs.readFile(path, {
            toolCallId: context?.callContext?.toolCallId,
          });
        } else {
          const fs = filesystemService.getFilesystem();
          content = await fs.readFile(path);
        }
      } catch (err) {
        return {
          results: [createErrorResult(`read_file '${path}': ${(err as Error).message}`)],
        };
      }

      const hasRange = startLineParam !== undefined || endLineParam !== undefined;
      if (hasRange) {
        const allLines = content.split('\n');
        if (allLines[allLines.length - 1] === '') allLines.pop();
        const totalLines = allLines.length;
        if (totalLines === 0) {
          return {
            results: [
              createOtherResult({
                path,
                content: '',
                start_line: 1,
                end_line: 0,
                total_lines: 0,
              }),
            ],
          };
        }
        const startLine = startLineParam ?? 1;
        const endLine =
          endLineParam && endLineParam > 0 ? Math.min(totalLines, endLineParam) : totalLines;
        if (startLine > totalLines) {
          return {
            results: [
              createErrorResult(
                `read_file '${path}': start_line ${startLine} exceeds file length (${totalLines} lines)`
              ),
            ],
          };
        }
        if (startLine > endLine) {
          return {
            results: [
              createErrorResult(
                `read_file '${path}': start_line (${startLine}) is after end_line (${endLine})`
              ),
            ],
          };
        }

        let sliced = allLines.slice(startLine - 1, endLine).join('\n');
        let truncated = false;
        if (estimateTokens(sliced) > SAFEGUARD_TOKEN_COUNT) {
          sliced = truncateTokens(sliced, SAFEGUARD_TOKEN_COUNT);
          truncated = true;
        }
        return {
          results: [
            createOtherResult({
              path,
              content: sliced,
              start_line: startLine,
              end_line: endLine,
              total_lines: totalLines,
              ...(truncated ? { truncated: true } : {}),
            }),
          ],
        };
      }

      let truncated = false;
      if (estimateTokens(content) > SAFEGUARD_TOKEN_COUNT) {
        content = truncateTokens(content, SAFEGUARD_TOKEN_COUNT);
        truncated = true;
      }
      return {
        results: [createOtherResult({ path, content, ...(truncated ? { truncated: true } : {}) })],
      };
    },
  };
};
