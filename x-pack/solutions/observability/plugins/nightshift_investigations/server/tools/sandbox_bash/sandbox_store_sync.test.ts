/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { loggerMock } from '@kbn/logging-mocks';
import type { FileEntry, FileEntryAccessor, FsEntry } from '@kbn/agent-builder-server/runner';
import type { AuditedSandboxSession } from '../../sandbox_audit';
import { createSandboxStoreSync } from './sandbox_store_sync';

const makeStore = (entries: Record<string, string>): FileEntryAccessor => {
  const dirs = new Map<string, FsEntry[]>();
  const addToDir = (dir: string, entry: FsEntry) => {
    const list = dirs.get(dir) ?? [];
    if (!list.some((e) => e.path === entry.path)) {
      list.push(entry);
      dirs.set(dir, list);
    }
  };
  for (const [path, text] of Object.entries(entries)) {
    const parts = path.split('/').filter(Boolean);
    for (let i = 0; i < parts.length - 1; i++) {
      const parent = i === 0 ? '/' : '/' + parts.slice(0, i).join('/');
      const dirPath = '/' + parts.slice(0, i + 1).join('/');
      addToDir(parent, { type: 'dir', path: dirPath });
    }
    const parent = parts.length === 1 ? '/' : '/' + parts.slice(0, -1).join('/');
    const fileEntry: FileEntry = {
      type: 'file',
      path,
      content: { plain_text: text, raw: text },
      metadata: { token_count: 1 },
    };
    addToDir(parent, fileEntry);
  }
  return {
    getEntry: async () => undefined,
    listEntries: async (dirPath: string) => dirs.get(dirPath) ?? [],
    entryExists: async (p: string) => dirs.has(p) || p in entries,
  };
};

const makeSession = (generation = 0): AuditedSandboxSession & { _generation: number } => {
  const session: AuditedSandboxSession & { _generation: number } = {
    sessionKey: {},
    isReset: false,
    _generation: generation,
    get generation() {
      return this._generation;
    },
    runCommand: jest.fn(),
    readFiles: jest.fn(),
    writeFiles: jest.fn(async (files) =>
      files.map((f) => ({ bytes_written: f.content.length, success: true }))
    ),
    mkdirs: jest.fn(),
    statFiles: jest.fn(),
  };
  return session;
};

describe('createSandboxStoreSync', () => {
  it('pushes only unmaterialized delta files and issues 0 RPCs when nothing changed', async () => {
    const sync = createSandboxStoreSync({ logger: loggerMock.create() });
    const session = makeSession(0);

    const store1 = makeStore({ '/slack_1/result.json': '{"a":1}' });
    await sync.syncBeforeExec({ session, resultStore: store1 });
    expect(session.writeFiles).toHaveBeenCalledTimes(1);
    expect(session.writeFiles).toHaveBeenCalledWith([
      { path: '/tool_calls/slack_1/result.json', content: Buffer.from('{"a":1}', 'utf8') },
    ]);

    // Second call with no new entries -> 0 RPCs.
    await sync.syncBeforeExec({ session, resultStore: store1 });
    expect(session.writeFiles).toHaveBeenCalledTimes(1);

    // Third call with one new entry -> pushes ONLY the new entry.
    const store2 = makeStore({
      '/slack_1/result.json': '{"a":1}',
      '/search_2/result.json': '{"b":2}',
    });
    await sync.syncBeforeExec({ session, resultStore: store2 });
    expect(session.writeFiles).toHaveBeenCalledTimes(2);
    expect(session.writeFiles).toHaveBeenLastCalledWith([
      { path: '/tool_calls/search_2/result.json', content: Buffer.from('{"b":2}', 'utf8') },
    ]);
  });

  it('re-pushes all store files when pod generation advances (eviction recovery)', async () => {
    const sync = createSandboxStoreSync({ logger: loggerMock.create() });
    const session = makeSession(0);
    const store = makeStore({ '/slack_1/result.json': '{"a":1}' });

    await sync.syncBeforeExec({ session, resultStore: store });
    expect(session.writeFiles).toHaveBeenCalledTimes(1);

    // Simulate pod eviction -> generation increments.
    session._generation = 1;
    await sync.syncBeforeExec({ session, resultStore: store });
    expect(session.writeFiles).toHaveBeenCalledTimes(2);
  });

  it('warns without throwing when sandbox rejects /tool_calls paths', async () => {
    const logger = loggerMock.create();
    const sync = createSandboxStoreSync({ logger });
    const session = makeSession(0);
    jest.mocked(session.writeFiles).mockResolvedValue([{ bytes_written: 0, success: false }]);

    await expect(
      sync.syncBeforeExec({
        session,
        resultStore: makeStore({ '/slack_1/result.json': '{"a":1}' }),
      })
    ).resolves.toBeUndefined();
    expect(logger.warn).toHaveBeenCalled();
  });
});
