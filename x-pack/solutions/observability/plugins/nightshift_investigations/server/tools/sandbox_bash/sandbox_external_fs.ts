/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import Path from 'path';
import type { KibanaRequest, Logger } from '@kbn/core/server';
import { internalTools } from '@kbn/agent-builder-common/tools';
import type {
  ExternalWorkspaceEntry,
  ExternalWorkspaceFs,
  ToolAvailabilityResult,
} from '@kbn/agent-builder-server';
import type { ExternalWorkspaceFsContext } from '@kbn/agent-builder-server/agents';
import type { SandboxFileEntry } from '@kbn/sandbox-plugin/server';
import type { AuditedSandboxSession, NightshiftSandboxStart } from '../../sandbox_audit';
import type { GetSandboxOutputRedactor } from './sandbox_output_redaction';
import type { SandboxWorkspaceManager } from './sandbox_workspace_manager';
import { resolveAbsolutePath, type SandboxCallContext } from './tool_utils';

const MAX_FILE_SIZE_BYTES = 10 * 1024 * 1024; // 10 MB

/**
 * Converts a flat list of absolute sandbox paths from `ListDirectory` into the nested tree
 * shape returned by Agent Builder's `list_files` tool.
 */
export const buildDirectoryTree = (
  basePath: string,
  entries: readonly SandboxFileEntry[]
): ExternalWorkspaceEntry[] => {
  const cleanBase = Path.posix.normalize(basePath).replace(/\/+$/, '') || '/';
  const prefix = cleanBase === '/' ? '/' : `${cleanBase}/`;

  interface MutableNode {
    name: string;
    type: 'file' | 'directory';
    childrenMap?: Map<string, MutableNode>;
  }

  const rootChildren = new Map<string, MutableNode>();

  for (const entry of entries) {
    const norm = Path.posix.normalize(entry.path);
    if (!norm.startsWith(prefix)) continue;
    const rel = norm.slice(prefix.length);
    if (!rel) continue;

    const segments = rel.split('/').filter(Boolean);
    let currentMap = rootChildren;
    for (let i = 0; i < segments.length; i++) {
      const name = segments[i];
      const isLast = i === segments.length - 1;
      let node = currentMap.get(name);
      if (!node) {
        const isDir = !isLast || entry.is_dir;
        node = isDir
          ? { name, type: 'directory', childrenMap: new Map() }
          : { name, type: 'file' };
        currentMap.set(name, node);
      } else if ((!isLast || entry.is_dir) && node.type !== 'directory') {
        node.type = 'directory';
        node.childrenMap = new Map();
      }
      if (!isLast) {
        node.childrenMap ??= new Map();
        currentMap = node.childrenMap;
      }
    }
  }

  const toExternalEntries = (map: Map<string, MutableNode>): ExternalWorkspaceEntry[] =>
    [...map.values()]
      .sort((a, b) => a.name.localeCompare(b.name))
      .map((node) => {
        if (node.type === 'directory' && node.childrenMap && node.childrenMap.size > 0) {
          return {
            name: node.name,
            type: 'directory',
            children: toExternalEntries(node.childrenMap),
          };
        }
        return { name: node.name, type: node.type };
      });

  return toExternalEntries(rootChildren);
};

export interface SandboxExternalWorkspaceFsFactoryDeps {
  getSandboxStart: () => NightshiftSandboxStart | undefined;
  sandboxWorkspaceManager: SandboxWorkspaceManager;
  getOutputRedactor?: GetSandboxOutputRedactor;
  checkAccess: (ctx: {
    request: KibanaRequest;
    spaceId: string;
  }) => Promise<ToolAvailabilityResult>;
  logger: Logger;
}

/**
 * Creates a per-run {@link ExternalWorkspaceFs} factory for Nightshift agent types so Agent
 * Builder's unified `read_file` and `list_files` tools read `/workspace` directly from the
 * conversation's audited gVisor sandbox pod instead of Agent Builder's empty ES VFS `/workspace`.
 */
export const createSandboxExternalWorkspaceFsFactory =
  ({
    getSandboxStart,
    sandboxWorkspaceManager,
    getOutputRedactor,
    checkAccess,
    logger,
  }: SandboxExternalWorkspaceFsFactoryDeps) =>
  (ctx: ExternalWorkspaceFsContext): ExternalWorkspaceFs => {
    const callContext: SandboxCallContext = {
      request: ctx.request,
      allowedConnectorIds: ctx.agentConfiguration.connector_ids ?? [],
      resolvedCredentials: new Map(),
    };
    let accessPromise: Promise<ToolAvailabilityResult> | undefined;

    const getReadySession = async (
      toolId: string,
      toolCallId?: string
    ): Promise<AuditedSandboxSession> => {
      if (!ctx.conversationId) {
        throw new Error('No conversation context available.');
      }
      accessPromise ??= checkAccess({ request: ctx.request, spaceId: ctx.spaceId });
      const access = await accessPromise;
      if (access.status !== 'available') {
        throw new Error(access.reason ?? 'Sandbox is not available.');
      }
      const sandboxStart = getSandboxStart();
      if (!sandboxStart) {
        throw new Error('Sandbox is not available.');
      }
      const session = sandboxStart.getSession(ctx.request, ctx.conversationId, {
        type: 'tool',
        toolId,
        toolCallId: toolCallId ?? 'external-workspace',
      });
      await sandboxWorkspaceManager.ensureWorkspaceReady({ session, callContext });
      return session;
    };

    return {
      async readFile(rawPath, opts) {
        const session = await getReadySession(internalTools.readFile, opts?.toolCallId);
        const resolvedPath = resolveAbsolutePath(rawPath);
        const [stat] = await session.statFiles([resolvedPath]);
        if (!stat?.exists) {
          throw new Error(`ENOENT: no such file or directory, open '${rawPath}'`);
        }
        if (stat.is_dir) {
          throw new Error(`EISDIR: illegal operation on a directory, read '${rawPath}'`);
        }
        if (stat.size > MAX_FILE_SIZE_BYTES) {
          throw new Error(
            `File too large (${Math.floor(stat.size / 1024 / 1024)} MB). Use nightshift_sandbox_bash to inspect with head/tail/grep.`
          );
        }

        const [readResult] = await session.readFiles([
          { path: resolvedPath, maxReadBytes: MAX_FILE_SIZE_BYTES },
        ]);
        if (!readResult?.success) {
          throw new Error(`Error reading file: ${rawPath}`);
        }

        let text = readResult.content.toString('utf8');
        if (getOutputRedactor) {
          try {
            const redactor = await getOutputRedactor(callContext);
            text = redactor.redact(text);
          } catch (err) {
            logger.warn(
              `Failed to redact sandbox file read output: ${err instanceof Error ? err.message : String(err)}`
            );
            throw err;
          }
        }
        return text;
      },

      async listFiles(rawPath, depth, opts) {
        const session = await getReadySession(internalTools.listFiles, opts?.toolCallId);
        if (!session.listDirectory) {
          throw new Error('Sandbox session does not support listDirectory.');
        }
        const resolvedPath = resolveAbsolutePath(rawPath);
        const [stat] = await session.statFiles([resolvedPath]);
        if (!stat?.exists) {
          throw new Error(`ENOENT: no such file or directory, scandir '${rawPath}'`);
        }
        if (!stat.is_dir) {
          throw new Error(`ENOTDIR: not a directory, scandir '${rawPath}'`);
        }
        const entries = await session.listDirectory({
          path: resolvedPath,
          max_depth: depth,
        });
        return buildDirectoryTree(resolvedPath, entries);
      },
    };
  };
