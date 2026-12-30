/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { BuiltinToolDefinition } from '@kbn/agent-builder-server';
import type { ToolHandlerStandardReturn } from '@kbn/agent-builder-server/tools';
import { registerGetConnectorsTool } from './get_connectors_tool';

const mockConnectorResponse = {
  connectorTypes: {
    '.slack': {
      instances: [
        { id: 'slack-1', name: 'Slack #general', isPreconfigured: false, isDeprecated: false },
        { id: 'slack-2', name: 'Slack #alerts', isPreconfigured: false, isDeprecated: false },
      ],
      subActions: [],
    },
    '.jira': {
      instances: [
        { id: 'jira-1', name: 'Jira Project', isPreconfigured: false, isDeprecated: false },
      ],
      subActions: [],
    },
    '.inference': {
      instances: [
        { id: 'inf-1', name: 'My Inference', isPreconfigured: false, isDeprecated: false },
      ],
      subActions: [
        { name: 'completion', displayName: 'Completion' },
        { name: 'rerank', displayName: 'Rerank' },
      ],
    },
  },
  totalConnectors: 4,
};

const invokeHandler = async (tool: BuiltinToolDefinition, input: unknown, context: unknown) =>
  (await tool.handler(input as never, context as never)) as ToolHandlerStandardReturn;

describe('registerGetConnectorsTool', () => {
  let registeredTool: BuiltinToolDefinition;
  const mockApi = {
    getAvailableConnectors: jest.fn().mockResolvedValue(mockConnectorResponse),
  } as any;

  beforeEach(() => {
    jest.clearAllMocks();
    const agentBuilder = {
      tools: {
        register: jest.fn((tool: BuiltinToolDefinition) => {
          registeredTool = tool;
        }),
      },
    } as any;
    registerGetConnectorsTool(agentBuilder, mockApi);
  });

  const context = { spaceId: 'default', request: {} } as any;

  it('registers with correct id', () => {
    expect(registeredTool.id).toBe('platform.workflows.get_connectors');
  });

  it('returns all connectors without filter, except legacy Slack', async () => {
    const result = await invokeHandler(registeredTool, {}, context);
    const data = result.results[0].data as any;
    expect(data.count).toBe(2);
    expect(data.totalAvailable).toBe(2);
    expect(data.connectors).toHaveLength(2);
    expect(data.stepTypesByActionType).toEqual({
      '.jira': ['jira'],
      '.inference': ['inference.completion', 'inference.rerank'],
    });
  });

  it('filters by actionTypeId', async () => {
    const result = await invokeHandler(registeredTool, { actionTypeId: '.jira' }, context);
    const data = result.results[0].data as any;
    expect(data.count).toBe(1);
    expect(data.connectors[0].actionTypeId).toBe('.jira');
    expect(data.stepTypesByActionType['.jira']).toEqual(['jira']);
  });

  it('filters by base stepType', async () => {
    const result = await invokeHandler(registeredTool, { stepType: 'slack' }, context);
    const data = result.results[0].data as any;
    expect(data.count).toBe(2);
    expect(
      data.connectors.every((c: any) =>
        data.stepTypesByActionType[c.actionTypeId]?.includes('slack')
      )
    ).toBe(true);
    expect(data.totalAvailable).toBe(4);
  });

  it('filters by sub-action stepType', async () => {
    const result = await invokeHandler(
      registeredTool,
      { stepType: 'inference.completion' },
      context
    );
    const data = result.results[0].data as any;
    expect(data.count).toBe(1);
    expect(data.connectors[0].actionTypeId).toBe('.inference');
    expect(data.stepTypesByActionType['.inference']).toContain('inference.completion');
    expect(data.stepTypesByActionType).not.toHaveProperty('.slack');
    expect(data.totalAvailable).toBe(2);
  });

  it('returns stepTypes with sub-actions for V2 connectors', async () => {
    const result = await invokeHandler(registeredTool, { actionTypeId: '.inference' }, context);
    const data = result.results[0].data as any;
    expect(data.stepTypesByActionType['.inference']).toEqual([
      'inference.completion',
      'inference.rerank',
    ]);
  });

  it('returns stepTypes with base type for V1 connectors', async () => {
    const result = await invokeHandler(registeredTool, { actionTypeId: '.slack' }, context);
    const data = result.results[0].data as any;
    expect(data.stepTypesByActionType['.slack']).toEqual(['slack']);
  });

  it('filters by search term', async () => {
    const result = await invokeHandler(registeredTool, { search: 'project' }, context);
    const data = result.results[0].data as any;
    expect(data.count).toBe(1);
    expect(data.connectors[0].name).toBe('Jira Project');
  });

  it('returns results in expected shape', async () => {
    const result = await invokeHandler(registeredTool, {}, context);
    expect(result.results).toHaveLength(1);
    expect(result.results[0].type).toBe('other');
    const data = result.results[0].data as any;
    expect(data).toHaveProperty('stepTypesByActionType');
    for (const connector of data.connectors) {
      expect(connector).toHaveProperty('id');
      expect(connector).toHaveProperty('name');
      expect(connector).toHaveProperty('actionTypeId');
      expect(connector).not.toHaveProperty('stepTypes');
    }
  });
});
