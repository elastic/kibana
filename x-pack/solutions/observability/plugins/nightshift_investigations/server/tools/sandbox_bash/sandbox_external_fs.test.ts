/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { httpServerMock } from '@kbn/core-http-server-mocks';
import { loggerMock } from '@kbn/logging-mocks';
import type { AuditedSandboxSession } from '../../sandbox_audit';
import { buildDirectoryTree, createSandboxExternalWorkspaceFsFactory } from './sandbox_external_fs';

const makeSession = (overrides: Partial<AuditedSandboxSession> = {}): AuditedSandboxSession => ({
  sessionKey: {},
  isReset: false,
  generation: 0,
  runCommand: jest.fn(),
  readFiles: jest.fn(),
  writeFiles: jest.fn(),
  mkdirs: jest.fn(),
  statFiles: jest.fn(),
  listDirectory: jest.fn(),
  ...overrides,
});

describe('buildDirectoryTree', () => {
  it('builds a sorted nested directory tree from flat SandboxFileEntry paths', () => {
    const tree = buildDirectoryTree('/workspace', [
      { path: '/workspace/wiki', size_bytes: 0, modified_time_sec: 0, is_dir: true },
      { path: '/workspace/wiki/README.md', size_bytes: 10, modified_time_sec: 0, is_dir: false },
      { path: '/workspace/connectors.md', size_bytes: 20, modified_time_sec: 0, is_dir: false },
    ]);

    expect(tree).toEqual([
      { name: 'connectors.md', type: 'file' },
      {
        name: 'wiki',
        type: 'directory',
        children: [{ name: 'README.md', type: 'file' }],
      },
    ]);
  });
});

describe('createSandboxExternalWorkspaceFsFactory', () => {
  it('reads and redacts sandbox files after ensuring workspace ready', async () => {
    const session = makeSession({
      statFiles: jest
        .fn()
        .mockResolvedValue([
          { path: '/workspace/a.txt', size: 12, is_dir: false, exists: true, modified_time_sec: 0 },
        ]),
      readFiles: jest
        .fn()
        .mockResolvedValue([
          { path: '/workspace/a.txt', content: Buffer.from('token=SECRET123'), success: true },
        ]),
    });
    const ensureWorkspaceReady = jest.fn().mockResolvedValue(undefined);
    const factory = createSandboxExternalWorkspaceFsFactory({
      getSandboxStart: () => ({
        getSession: jest.fn().mockReturnValue(session),
        getSessionForSpace: jest.fn(),
      }),
      sandboxWorkspaceManager: { ensureWorkspaceReady },
      getOutputRedactor: async () => ({ redact: (s) => s.replace('SECRET123', '[REDACTED]') }),
      checkAccess: async () => ({ status: 'available' }),
      logger: loggerMock.create(),
    });

    const fs = factory({
      request: httpServerMock.createKibanaRequest(),
      spaceId: 'default',
      conversationId: 'conv-1',
      agentConfiguration: { tools: [] },
    });

    const content = await fs.readFile('a.txt', { toolCallId: 'tc-1' });
    expect(ensureWorkspaceReady).toHaveBeenCalledTimes(1);
    expect(content).toBe('token=[REDACTED]');
  });

  it('lists directories via session.listDirectory', async () => {
    const session = makeSession({
      statFiles: jest
        .fn()
        .mockResolvedValue([
          { path: '/workspace/wiki', size: 0, is_dir: true, exists: true, modified_time_sec: 0 },
        ]),
      listDirectory: jest
        .fn()
        .mockResolvedValue([
          { path: '/workspace/wiki/INDEX.md', size_bytes: 5, modified_time_sec: 0, is_dir: false },
        ]),
    });
    const factory = createSandboxExternalWorkspaceFsFactory({
      getSandboxStart: () => ({
        getSession: jest.fn().mockReturnValue(session),
        getSessionForSpace: jest.fn(),
      }),
      sandboxWorkspaceManager: { ensureWorkspaceReady: jest.fn().mockResolvedValue(undefined) },
      checkAccess: async () => ({ status: 'available' }),
      logger: loggerMock.create(),
    });

    const fs = factory({
      request: httpServerMock.createKibanaRequest(),
      spaceId: 'default',
      conversationId: 'conv-1',
      agentConfiguration: { tools: [] },
    });

    const entries = await fs.listFiles('/workspace/wiki', 2);
    expect(session.listDirectory).toHaveBeenCalledWith({ path: '/workspace/wiki', max_depth: 2 });
    expect(entries).toEqual([{ name: 'INDEX.md', type: 'file' }]);
  });
});
