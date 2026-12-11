/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import Path from 'path';
import { z, lazySchema } from '@kbn/zod/v4';
import type { IFileSystem } from 'just-bash';
import { ToolType } from '@kbn/agent-builder-common';
import { internalTools } from '@kbn/agent-builder-common/tools';
import { createErrorResult, createOtherResult } from '@kbn/agent-builder-server';
import type { InternalBuiltinToolDefinition } from '@kbn/agent-builder-server/tools';
import type { IFilesystemService } from '@kbn/agent-builder-server/runner';
import { MOUNT_POINTS } from '../../filesystem/mount_points';
import { isVirtualStorePath } from './read_file';

const MAX_DEPTH = 5;

const schema = lazySchema(() =>
  z.object({
    path: z
      .string()
      .describe(
        'Path of the directory to list (relative paths resolve under /workspace when available)'
      ),
    depth: z
      .number()
      .min(1)
      .max(MAX_DEPTH)
      .optional()
      .default(1)
      .describe(
        `Level of depth to include (1 = immediate children only, 2 = include children of subdirectories, etc.). Capped at ${MAX_DEPTH}.`
      ),
  })
);

export const createListFilesTool = ({
  filesystemService,
}: {
  filesystemService: IFilesystemService;
}): InternalBuiltinToolDefinition<typeof schema> => {
  const hasExternalWorkspace = filesystemService.getExternalWorkspaceFs?.() !== undefined;

  return {
    id: internalTools.listFiles,
    description: hasExternalWorkspace
      ? 'List the entries of a directory under /workspace, /tool_calls, or /skills.'
      : 'List the entries of a directory in the virtual file system (VFS).',
    type: ToolType.builtin,
    schema,
    tags: ['filesystem'],
    handler: async ({ path, depth = 1 }, context) => {
      const externalWorkspaceFs = filesystemService.getExternalWorkspaceFs?.();
      const toolCallId = context?.callContext?.toolCallId;
      try {
        if (externalWorkspaceFs) {
          const trimmed = path.trim();
          const normalized = trimmed.startsWith('/') ? Path.posix.normalize(trimmed) : undefined;
          if (normalized === '/') {
            const fs = filesystemService.getFilesystem();
            const entries: ListEntry[] = [];

            const workspaceEntry: ListEntry = { name: 'workspace', type: 'directory' };
            if (depth > 1) {
              workspaceEntry.children = await externalWorkspaceFs.listFiles(
                MOUNT_POINTS.workspace,
                depth - 1,
                { toolCallId }
              );
            }
            entries.push(workspaceEntry);

            for (const mountPoint of [MOUNT_POINTS.toolCalls, MOUNT_POINTS.skills]) {
              const name = mountPoint.slice(1);
              try {
                const childNames = await fs.readdir(mountPoint);
                if (childNames.length > 0 || mountPoint === MOUNT_POINTS.toolCalls) {
                  const entry: ListEntry = { name, type: 'directory' };
                  if (depth > 1) {
                    entry.children = await walk(fs, mountPoint, depth - 1);
                  }
                  entries.push(entry);
                }
              } catch {
                // Ignore empty/unavailable virtual store roots.
              }
            }

            return {
              results: [createOtherResult({ path, depth, entries })],
            };
          }

          if (isVirtualStorePath(path)) {
            const fs = filesystemService.getFilesystem();
            const entries = await walk(fs, path, depth);
            return {
              results: [createOtherResult({ path, depth, entries })],
            };
          }

          const entries = await externalWorkspaceFs.listFiles(path, depth, { toolCallId });
          return {
            results: [createOtherResult({ path, depth, entries })],
          };
        }

        const fs = filesystemService.getFilesystem();
        const entries = await walk(fs, path, depth);
        return {
          results: [createOtherResult({ path, depth, entries })],
        };
      } catch (err) {
        return {
          results: [createErrorResult(`list_files '${path}': ${(err as Error).message}`)],
        };
      }
    },
  };
};

interface ListEntry {
  name: string;
  type: 'file' | 'directory';
  children?: ListEntry[];
}

const joinPath = (dir: string, name: string): string =>
  dir.endsWith('/') ? `${dir}${name}` : `${dir}/${name}`;

const walk = async (fs: IFileSystem, dir: string, remaining: number): Promise<ListEntry[]> => {
  const names = await fs.readdir(dir);
  return Promise.all(
    names.map(async (name) => {
      const childPath = joinPath(dir, name);
      const stat = await fs.stat(childPath);
      if (stat.isDirectory) {
        const entry: ListEntry = { name, type: 'directory' };
        if (remaining > 1) {
          entry.children = await walk(fs, childPath, remaining - 1);
        }
        return entry;
      }
      return { name, type: 'file' };
    })
  );
};
