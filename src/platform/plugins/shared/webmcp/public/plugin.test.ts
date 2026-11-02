/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { coreMock } from '@kbn/core/public/mocks';
import type { ModelContext } from './adapter/webmcp_api';
import { WebmcpPlugin } from './plugin';
import { makeSampleCtx, sampleTool } from './test_utils/sample_tool';

const makePlugin = ({ dev, enabled }: { dev: boolean; enabled: boolean }) => {
  const initializerContext = coreMock.createPluginInitializerContext({ enabled });
  Object.assign(initializerContext.env.mode, { dev });
  return new WebmcpPlugin(initializerContext);
};

const installFakeModelContext = () => {
  const registered: string[] = [];
  const context: ModelContext = {
    registerTool: async (tool) => {
      registered.push(tool.name);
    },
    getTools: async () => registered.map((name) => ({ name })),
    executeTool: async () => undefined,
  };
  Object.defineProperty(document, 'modelContext', { value: context, configurable: true });
  return {
    registered,
    uninstall: () => {
      delete (document as { modelContext?: unknown }).modelContext;
    },
  };
};

describe('WebmcpPlugin', () => {
  afterEach(() => {
    delete (document as { modelContext?: unknown }).modelContext;
  });

  it.each([
    { dev: false, enabled: true, reason: 'not_dev_mode' },
    { dev: true, enabled: false, reason: 'not_enabled' },
    { dev: true, enabled: true, reason: 'api_unsupported' },
  ])('is inactive ($reason) and registers nothing', async ({ dev, enabled, reason }) => {
    const start = makePlugin({ dev, enabled }).start(coreMock.createStart());
    expect(start.activation).toEqual({ active: false, reason });
    const handle = await start.register(
      sampleTool(),
      makeSampleCtx(),
      new AbortController().signal
    );
    expect(handle.status).toBe('failed');
    expect(handle.error).toContain(reason);
    expect(start.snapshot()).toEqual({ registrations: [], liveNames: [] });
  });

  it('activates in dev with opt-in and a supported API, and registers natively', async () => {
    const fake = installFakeModelContext();
    try {
      const start = makePlugin({ dev: true, enabled: true }).start(coreMock.createStart());
      expect(start.activation).toEqual({ active: true });
      const handle = await start.register(
        sampleTool(),
        makeSampleCtx(),
        new AbortController().signal
      );
      expect(handle.status).toBe('registered');
      expect(fake.registered).toEqual(['sample_read']);
      expect(start.snapshot().liveNames).toEqual(['sample_read']);
    } finally {
      fake.uninstall();
    }
  });

  it('exposes the headless helpers regardless of activation', async () => {
    const start = makePlugin({ dev: false, enabled: false }).start(coreMock.createStart());
    const def = start.defineTool(sampleTool());
    expect(start.dumpCatalog([def]).tools[0].name).toBe('sample_read');
    const result = await start.executeDefinition(def, makeSampleCtx(), { id: 'a' });
    expect(result).toMatchObject({ ok: true, data: { seen: 'a' } });
  });
});
