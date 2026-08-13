/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { platformCoreTools, ToolResultType } from '@kbn/agent-builder-common';
import type { ToolHandlerStandardReturn } from '@kbn/agent-builder-server/tools';
import { agentBuilderMocks } from '@kbn/agent-builder-plugin/server/mocks';

jest.mock('@kbn/agent-builder-genai-utils/tools/utils/esql', () => ({
  ...jest.requireActual('@kbn/agent-builder-genai-utils/tools/utils/esql'),
  executeEsql: jest.fn(),
}));

import { executeEsql } from '@kbn/agent-builder-genai-utils/tools/utils/esql';
import { executeEsqlTool } from './execute_esql';
import { createSchemaContext, resolveToolSchema } from './test_utils';

const executeEsqlMock = executeEsql as jest.MockedFunction<typeof executeEsql>;

const createHandlerContext = () => {
  const context = agentBuilderMocks.tools.createHandlerContext();
  context.attachments.getActive.mockReturnValue([]);
  return context;
};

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

  it('runs the query but returns a warning when explicit time_range has no ?_tstart/?_tend placeholders', async () => {
    const tool = executeEsqlTool();
    const result = (await tool.handler(
      {
        query: 'FROM logs | STATS c = COUNT(*)',
        time_range: { from: 'now-24h', to: 'now' },
        limit: 100,
      },
      createHandlerContext()
    )) as ToolHandlerStandardReturn;

    expect(executeEsqlMock).toHaveBeenCalledTimes(1);
    const esqlResults = result.results.find((r) => r.type === ToolResultType.esqlResults);
    expect(esqlResults?.data).not.toHaveProperty('time_range');

    const warning = result.results.find((r) => r.type === ToolResultType.other);
    expect(warning?.data).toMatchObject({
      warning: expect.stringContaining('time_range was not applied'),
    });
  });

  it('omits time_range from results when query has no placeholders and no explicit time_range', async () => {
    const tool = executeEsqlTool();
    const result = (await tool.handler(
      { query: 'FROM logs | STATS c = COUNT(*)', limit: 100 },
      createHandlerContext()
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
      },
      createHandlerContext()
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
      },
      createHandlerContext()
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

      await executeEsqlTool().handler(schema.parse({ query: 'FROM logs' }), createHandlerContext());

      expect(executeEsqlMock.mock.calls[0][0]).toMatchObject({ includeFrozen: false });
    });

    it('includes frozen tier indices by default when the space setting is enabled', async () => {
      const schema = await getSchema(true);

      await executeEsqlTool().handler(schema.parse({ query: 'FROM logs' }), createHandlerContext());

      expect(executeEsqlMock.mock.calls[0][0]).toMatchObject({ includeFrozen: true });
    });

    it('lets the agent override the default', async () => {
      const schema = await getSchema(true);

      await executeEsqlTool().handler(
        schema.parse({ query: 'FROM logs', include_frozen: false }),
        createHandlerContext()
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
          createHandlerContext()
        );

        expect(executeEsqlMock.mock.calls[0][0]).toMatchObject({ includeFrozen: false });
      });

      it('does not mention data tiers in the description', () => {
        expect(tool.description).not.toContain('include_frozen');
        expect(tool.description).not.toContain('Data tiers');
        expect(tool.description).toMatch(/the lowest limit will always prevail\.$/);
      });
    });
  });
});
