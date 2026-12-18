/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { platformCoreTools, ToolResultType } from '@kbn/agent-builder-common';
import type { AttachmentStateManager } from '@kbn/agent-builder-server/attachments';
import type { ToolHandlerStandardReturn } from '@kbn/agent-builder-server/tools';
import { executeEsqlTool } from './execute_esql';
import { createSchemaContext, resolveToolSchema } from './test_utils';

jest.mock('@kbn/agent-builder-genai-utils/tools/utils/esql', () => {
  const actual = jest.requireActual('@kbn/agent-builder-genai-utils/tools/utils/esql');
  return {
    ...actual,
    executeEsql: jest.fn(),
  };
});

jest.mock('@kbn/agent-builder-server/tools', () => ({
  ...jest.requireActual('@kbn/agent-builder-server/tools'),
  getToolResultId: jest.fn(() => 'tool-result-id'),
}));

import { executeEsql } from '@kbn/agent-builder-genai-utils/tools/utils/esql';

const executeEsqlMock = executeEsql as jest.MockedFunction<typeof executeEsql>;

const emptyAttachments = {
  getActive: () => [],
} as unknown as AttachmentStateManager;

const createHandlerContext = () => ({
  esClient: {
    asCurrentUser: {},
  },
  attachments: emptyAttachments,
});

describe('executeEsqlTool', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    executeEsqlMock.mockResolvedValue({
      columns: [{ name: 'c', type: 'long' }],
      values: [[42]],
    });
  });

  it('has the platform execute_esql tool id', () => {
    expect(executeEsqlTool().id).toBe(platformCoreTools.executeEsql);
  });

  describe('query timeout', () => {
    it('passes the space query timeout as requestTimeoutMs', async () => {
      const tool = executeEsqlTool();
      await tool.handler({ query: 'FROM logs', limit: 100, include_frozen: false }, {
        ...createHandlerContext(),
        toolQueryTimeoutMs: 180_000,
      } as any);

      expect(executeEsqlMock).toHaveBeenCalledWith(
        expect.objectContaining({ requestTimeoutMs: 180_000 })
      );
      expect(executeEsqlMock.mock.calls[0][0]).not.toHaveProperty('timeoutMs');
    });

    it('keeps timeout_seconds as the shortening deadline next to the space query timeout', async () => {
      const tool = executeEsqlTool();
      await tool.handler(
        { query: 'FROM logs', limit: 100, include_frozen: false, timeout_seconds: 10 },
        { ...createHandlerContext(), toolQueryTimeoutMs: 180_000 } as any
      );

      expect(executeEsqlMock).toHaveBeenCalledWith(
        expect.objectContaining({ timeoutMs: 10_000, requestTimeoutMs: 180_000 })
      );
    });

    it('passes neither when the space query timeout override is off and no timeout_seconds is given', async () => {
      const tool = executeEsqlTool();
      await tool.handler(
        { query: 'FROM logs', limit: 100, include_frozen: false },
        createHandlerContext() as any
      );

      expect(executeEsqlMock.mock.calls[0][0]).not.toHaveProperty('requestTimeoutMs');
      expect(executeEsqlMock.mock.calls[0][0]).not.toHaveProperty('timeoutMs');
    });
  });

  it('runs the query but returns a warning when explicit time_range has no ?_tstart/?_tend placeholders', async () => {
    const tool = executeEsqlTool();
    const result = (await tool.handler(
      {
        query: 'FROM logs | STATS c = COUNT(*)',
        time_range: { from: 'now-24h', to: 'now' },
        limit: 100,
        include_frozen: false,
      },
      createHandlerContext() as any
    )) as ToolHandlerStandardReturn;

    expect(executeEsqlMock).toHaveBeenCalledTimes(1);
    const esqlResults = result.results.find((r) => r.type === ToolResultType.esqlResults);
    expect(esqlResults?.data).not.toHaveProperty('time_range');

    const warning = result.results.find((r) => r.type === ToolResultType.other);
    expect(warning?.data).toMatchObject({
      warning: expect.stringContaining('time_range was not applied'),
    });
  });

  it('suggests the PROMQL start and end options when a PROMQL query does not apply the time_range', async () => {
    const tool = executeEsqlTool();
    const result = (await tool.handler(
      {
        query: 'PROMQL index=metrics step=1m load=(avg by (instance) (node_load1))',
        time_range: { from: 'now-24h', to: 'now' },
        limit: 100,
        include_frozen: false,
      },
      createHandlerContext() as any
    )) as ToolHandlerStandardReturn;

    const { warning } = result.results.find((r) => r.type === ToolResultType.other)?.data as {
      warning: string;
    };
    expect(warning).toContain('start=?_tstart end=?_tend');
    expect(warning).not.toContain('WHERE @timestamp >= ?_tstart');
  });

  it('omits time_range from results when query has no placeholders and no explicit time_range', async () => {
    const tool = executeEsqlTool();
    const result = (await tool.handler(
      { query: 'FROM logs | STATS c = COUNT(*)', limit: 100, include_frozen: false },
      createHandlerContext() as any
    )) as ToolHandlerStandardReturn;

    expect(executeEsqlMock).toHaveBeenCalledTimes(1);
    const esqlResults = result.results.find((r) => r.type === ToolResultType.esqlResults);
    expect(esqlResults?.data).not.toHaveProperty('time_range');
    expect(result.results.find((r) => r.type === ToolResultType.other)).toBeUndefined();
  });

  it('executes and includes time_range when both placeholders are present', async () => {
    const tool = executeEsqlTool();
    const timeRange = { from: 'now-24h', to: 'now' };
    const result = (await tool.handler(
      {
        query:
          'FROM logs | WHERE @timestamp >= ?_tstart AND @timestamp < ?_tend | STATS c = COUNT(*)',
        time_range: timeRange,
        limit: 100,
        include_frozen: false,
      },
      createHandlerContext() as any
    )) as ToolHandlerStandardReturn;

    expect(executeEsqlMock).toHaveBeenCalledTimes(1);
    const callParams = executeEsqlMock.mock.calls[0][0].params ?? [];
    expect(callParams.some((p) => '_tstart' in p)).toBe(true);
    expect(callParams.some((p) => '_tend' in p)).toBe(true);

    const esqlResults = result.results.find((r) => r.type === ToolResultType.esqlResults);
    expect(esqlResults?.data).toMatchObject({
      time_range: timeRange,
      values: [[42]],
    });
    expect(result.results.find((r) => r.type === ToolResultType.other)).toBeUndefined();
  });

  it('allows absolute @timestamp queries without explicit time_range and omits time_range from results', async () => {
    const tool = executeEsqlTool();
    const result = (await tool.handler(
      {
        query:
          'FROM logs | WHERE @timestamp >= "2026-07-06T20:00:00Z" AND @timestamp <= NOW() | LIMIT 1',
        limit: 100,
        include_frozen: false,
      },
      createHandlerContext() as any
    )) as ToolHandlerStandardReturn;

    expect(executeEsqlMock).toHaveBeenCalledTimes(1);
    const esqlResults = result.results.find((r) => r.type === ToolResultType.esqlResults);
    expect(esqlResults?.data).not.toHaveProperty('time_range');
  });

  describe('include_frozen', () => {
    const getSchema = (includeFrozenByDefault: boolean) =>
      resolveToolSchema(executeEsqlTool(), includeFrozenByDefault);

    it('excludes frozen tier indices by default', async () => {
      const schema = await getSchema(false);

      await executeEsqlTool().handler(
        schema.parse({ query: 'FROM logs' }),
        createHandlerContext() as any
      );

      expect(executeEsqlMock.mock.calls[0][0]).toMatchObject({ includeFrozen: false });
    });

    it('includes frozen tier indices by default when the space setting is enabled', async () => {
      const schema = await getSchema(true);

      await executeEsqlTool().handler(
        schema.parse({ query: 'FROM logs' }),
        createHandlerContext() as any
      );

      expect(executeEsqlMock.mock.calls[0][0]).toMatchObject({ includeFrozen: true });
    });

    it('lets the agent override the default', async () => {
      const schema = await getSchema(true);

      await executeEsqlTool().handler(
        schema.parse({ query: 'FROM logs', include_frozen: false }),
        createHandlerContext() as any
      );

      expect(executeEsqlMock.mock.calls[0][0]).toMatchObject({ includeFrozen: false });
    });

    it('reuses the same schema instance for a given default', async () => {
      expect(await getSchema(true)).toBe(await getSchema(true));
      expect(await getSchema(false)).toBe(await getSchema(false));
      expect(await getSchema(true)).not.toBe(await getSchema(false));
    });

    it('describes how to opt in to the frozen tier', () => {
      expect(executeEsqlTool().description).toContain('include_frozen');
    });

    describe('in serverless', () => {
      const tool = executeEsqlTool({ isServerless: true });

      it('does not expose include_frozen or read the space setting', async () => {
        const context = createSchemaContext(true);
        const schema = await tool.getSchema(context);

        expect(schema.shape).not.toHaveProperty('include_frozen');
        expect(context.uiSettings.get).not.toHaveBeenCalled();
      });

      it('excludes frozen tier indices even when include_frozen is passed', async () => {
        const schema = await tool.getSchema(createSchemaContext(true));

        await tool.handler(
          schema.parse({ query: 'FROM logs', include_frozen: true }),
          createHandlerContext() as any
        );

        expect(executeEsqlMock.mock.calls[0][0]).toMatchObject({ includeFrozen: false });
      });

      it('does not mention data tiers in the description', () => {
        expect(tool.description).not.toContain('include_frozen');
        expect(tool.description).not.toContain('Data tiers');
        expect(tool.description).toContain('## API documentation');
      });
    });
  });

  describe('timeout_seconds', () => {
    const schema = () => resolveToolSchema(executeEsqlTool(), false);

    it('accepts 1 to 300 whole seconds, or none', async () => {
      const { safeParse } = await schema();

      expect(safeParse({ query: 'FROM logs' }).success).toBe(true);
      expect(safeParse({ query: 'FROM logs', timeout_seconds: 1 }).success).toBe(true);
      expect(safeParse({ query: 'FROM logs', timeout_seconds: 300 }).success).toBe(true);
    });

    it.each([0, 301, 1.5, -5])('rejects timeout_seconds %p', async (timeout_seconds) => {
      const { safeParse } = await schema();

      expect(safeParse({ query: 'FROM logs', timeout_seconds }).success).toBe(false);
    });

    it('converts seconds to milliseconds for the ES|QL helper', async () => {
      await executeEsqlTool().handler(
        { query: 'FROM logs', limit: 100, include_frozen: false, timeout_seconds: 60 },
        createHandlerContext() as any
      );

      expect(executeEsqlMock.mock.calls[0][0]).toMatchObject({ timeoutMs: 60_000 });
    });

    it('passes no timeout to the ES|QL helper when the caller omits it', async () => {
      await executeEsqlTool().handler(
        { query: 'FROM logs', limit: 100, include_frozen: false },
        createHandlerContext() as any
      );

      expect(executeEsqlMock.mock.calls[0][0]).not.toHaveProperty('timeoutMs');
    });
  });

  describe('filter', () => {
    it('forwards a supplied filter to the ES|QL helper', async () => {
      const tool = executeEsqlTool();
      const filter = { term: { status: 'open' } };

      await tool.handler(
        { query: 'FROM logs', limit: 100, include_frozen: false, filter },
        createHandlerContext() as any
      );

      expect(executeEsqlMock.mock.calls[0][0]).toMatchObject({ filter });
    });

    it('passes no filter when the caller omits one', async () => {
      const tool = executeEsqlTool();

      await tool.handler(
        { query: 'FROM logs', limit: 100, include_frozen: false },
        createHandlerContext() as any
      );

      expect(executeEsqlMock.mock.calls[0][0].filter).toBeUndefined();
    });

    it('keeps the filter out of the echoed ES|QL query', async () => {
      const tool = executeEsqlTool();
      const filter = { range: { '@timestamp': { gte: 'now-1h' } } };

      const result = (await tool.handler(
        {
          query: 'FROM logs | WHERE host == ?host',
          params: { host: 'server-1' },
          limit: 100,
          include_frozen: false,
          filter,
        },
        createHandlerContext() as any
      )) as ToolHandlerStandardReturn;

      expect(executeEsqlMock.mock.calls[0][0]).toMatchObject({
        query: 'FROM logs | WHERE host == ?host',
        filter,
      });

      const query = result.results.find((r) => r.type === ToolResultType.query);
      expect((query?.data as { esql: string }).esql).not.toContain('range');
    });

    it('accepts a verbose filter that stays under the size limit', async () => {
      const filter = {
        bool: {
          should: Array.from({ length: 500 }, (_, i) => ({ term: { host: `server-${i}` } })),
          minimum_should_match: 1,
        },
      };
      const schema = await resolveToolSchema(executeEsqlTool(), false);

      expect(schema.safeParse({ query: 'FROM logs', filter }).success).toBe(true);
    });

    it('rejects a filter that exceeds the size limit once serialized', async () => {
      const filter = {
        bool: {
          should: Array.from({ length: 5000 }, (_, i) => ({ term: { host: `server-${i}` } })),
          minimum_should_match: 1,
        },
      };
      expect(JSON.stringify(filter).length).toBeGreaterThan(100_000);

      const schema = await resolveToolSchema(executeEsqlTool(), false);
      const result = schema.safeParse({ query: 'FROM logs', filter });

      expect(result.success).toBe(false);
      expect(result.error?.issues[0].message).toContain('at most 100000 characters');
    });

    it('propagates a rejected filter so the runner can convert it into an error result', async () => {
      const tool = executeEsqlTool();
      executeEsqlMock.mockRejectedValue(new Error('parsing_exception: unknown query [nope]'));

      await expect(
        tool.handler(
          { query: 'FROM logs', limit: 100, include_frozen: false, filter: { nope: {} } },
          createHandlerContext() as any
        )
      ).rejects.toThrow('parsing_exception');
    });
  });
});
