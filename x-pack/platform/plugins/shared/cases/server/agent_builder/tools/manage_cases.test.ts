/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { coreMock, httpServerMock, loggingSystemMock } from '@kbn/core/server/mocks';
import type { AvailabilityContext } from '@kbn/agent-builder-server';
import type { ToolHandlerContext } from '@kbn/agent-builder-server/tools';
import type { AgentBuilderPluginStart } from '@kbn/agent-builder-plugin/server';
import { createCasesClientMock } from '../../client/mocks';
import { manageCasesTool } from './manage_cases';
import { makeCoreWithSolution } from '../utils/mock_core_with_solution';
import { createCasesToolAvailability } from '../utils/get_cases_tool_availability';

describe('manageCasesTool availability', () => {
  it('returns unavailable for es solution', async () => {
    const coreSetup = makeCoreWithSolution('es');
    const availability = createCasesToolAvailability(coreSetup, loggingSystemMock.createLogger());
    const tool = { ...manageCasesTool(jest.fn(), false, true), availability };
    const request = httpServerMock.createKibanaRequest();
    const result = await tool.availability!.handler({ request } as AvailabilityContext);
    expect(result).toEqual({ status: 'unavailable', reason: expect.any(String) });
  });

  it('returns available for classic solution', async () => {
    const coreSetup = makeCoreWithSolution('classic');
    const availability = createCasesToolAvailability(coreSetup, loggingSystemMock.createLogger());
    const tool = { ...manageCasesTool(jest.fn(), false, true), availability };
    const request = httpServerMock.createKibanaRequest();
    const result = await tool.availability!.handler({ request } as AvailabilityContext);
    expect(result).toEqual({ status: 'available' });
  });

  it('cacheMode is space', () => {
    const coreSetup = coreMock.createSetup();
    coreSetup.getStartServices.mockResolvedValue([coreMock.createStart(), {}, {}]);
    const availability = createCasesToolAvailability(coreSetup, loggingSystemMock.createLogger());
    const tool = { ...manageCasesTool(jest.fn(), false, true), availability };
    expect(tool.availability?.cacheMode).toBe('space');
  });
});

describe('manageCasesTool from_current_conversation', () => {
  it('pre-fills title, description, and assignees from an investigation conversation and attaches all supported attachments', async () => {
    const casesClient = createCasesClientMock();
    const createdCase = {
      id: 'case-new-1',
      title: 'Credential dumping on web-01',
      description: '### Summary\n\nLSASS read detected\n\n### Description\n\nFull timeline',
      status: 'open',
      severity: 'low',
      owner: 'securitySolution',
      tags: [],
      assignees: [{ uid: 'u-1' }, { uid: 'u-2' }],
      totalAlerts: 2,
      totalComment: 1,
      connector: { id: 'none', name: 'none', type: '.none', fields: null },
      created_at: '2026-01-01T00:00:00.000Z',
      updated_at: null,
      settings: { syncAlerts: true },
    };
    casesClient.cases.create.mockResolvedValue(createdCase as never);
    casesClient.attachments.bulkCreateAndGetCase.mockResolvedValue(createdCase as never);

    const getConversation = jest.fn().mockResolvedValue({
      id: 'conv-inv-1',
      title: 'Credential dumping on web-01',
      agent_id: 'alertzero',
      template_id: 'investigation',
      metadata: {
        summary: 'LSASS read detected',
        description: 'Full timeline',
        assignees: ['u-1', 'u-2'],
      },
    });
    const getAgentBuilderStart = jest.fn().mockResolvedValue({
      conversations: {
        getScopedClient: jest.fn().mockResolvedValue({ get: getConversation }),
      },
    } as unknown as AgentBuilderPluginStart);

    const tool = manageCasesTool(
      jest.fn().mockResolvedValue(casesClient),
      false,
      true,
      getAgentBuilderStart
    );

    const attachments = {
      add: jest.fn().mockResolvedValue({ id: 'att-case-1' }),
      getActive: jest.fn().mockReturnValue([]),
      getAll: jest.fn().mockReturnValue([]),
      get: jest.fn(),
      delete: jest.fn(),
      update: jest.fn(),
      list: jest.fn(),
    };
    const toolContext = {
      request: httpServerMock.createKibanaRequest(),
      spaceId: 'default',
      logger: loggingSystemMock.createLogger(),
      attachments,
      events: { sendUiEvent: jest.fn() },
      runContext: {
        stack: [
          {
            type: 'agent',
            agentId: 'alertzero',
            agentName: 'AlertZero',
            conversationId: 'conv-inv-1',
          },
        ],
      },
    } as unknown as ToolHandlerContext;

    await tool.handler(
      {
        mode: 'create',
        owner: 'securitySolution',
        from_current_conversation: true,
      } as never,
      toolContext
    );

    expect(getConversation).toHaveBeenCalledWith('conv-inv-1');
    expect(casesClient.cases.create).toHaveBeenCalledWith(
      expect.objectContaining({
        title: 'Credential dumping on web-01',
        description: '### Summary\n\nLSASS read detected\n\n### Description\n\nFull timeline',
        assignees: [{ uid: 'u-1' }, { uid: 'u-2' }],
        owner: 'securitySolution',
      })
    );
    expect(casesClient.attachments.bulkCreateAndGetCase).toHaveBeenCalledWith({
      caseId: 'case-new-1',
      attachments: [
        {
          type: 'chat',
          owner: 'securitySolution',
          attachmentId: 'conv-inv-1',
        },
      ],
      chatExpansionMode: 'all',
      liveChatAttachments: { conversationId: 'conv-inv-1', attachments: [] },
    });
  });
});

describe('manageCasesTool conversation_id of another conversation', () => {
  it('does not overlay the running conversation attachments onto a different conversation', async () => {
    const casesClient = createCasesClientMock();
    const createdCase = {
      id: 'case-new-1',
      title: 'Other',
      description: 'desc',
      status: 'open',
      severity: 'low',
      owner: 'securitySolution',
      tags: [],
      assignees: [],
      totalAlerts: 0,
      totalComment: 0,
      connector: { id: 'none', name: 'none', type: '.none', fields: null },
      created_at: '2026-01-01T00:00:00.000Z',
      updated_at: null,
      settings: { syncAlerts: true },
    };
    casesClient.cases.create.mockResolvedValue(createdCase as never);
    casesClient.attachments.bulkCreateAndGetCase.mockResolvedValue(createdCase as never);
    const getAgentBuilderStart = jest.fn().mockResolvedValue({
      conversations: {
        getScopedClient: jest.fn().mockResolvedValue({
          get: jest.fn().mockResolvedValue({ id: 'conv-other', title: 'Other', metadata: {} }),
        }),
      },
    } as unknown as AgentBuilderPluginStart);
    const tool = manageCasesTool(
      jest.fn().mockResolvedValue(casesClient),
      false,
      true,
      getAgentBuilderStart
    );
    const toolContext = {
      request: httpServerMock.createKibanaRequest(),
      spaceId: 'default',
      logger: loggingSystemMock.createLogger(),
      attachments: {
        add: jest.fn().mockResolvedValue({ id: 'att-1' }),
        getActive: jest.fn().mockReturnValue([]),
        getAll: jest.fn().mockReturnValue([{ id: 'live-1' }]),
      },
      events: { sendUiEvent: jest.fn() },
      runContext: {
        stack: [
          {
            type: 'agent',
            agentId: 'alertzero',
            agentName: 'AlertZero',
            conversationId: 'conv-cur',
          },
        ],
      },
    } as unknown as ToolHandlerContext;

    await tool.handler(
      { mode: 'create', owner: 'securitySolution', conversation_id: 'conv-other' } as never,
      toolContext
    );

    expect(casesClient.attachments.bulkCreateAndGetCase).toHaveBeenCalledWith(
      expect.objectContaining({ liveChatAttachments: undefined })
    );
  });
});

describe('manageCasesTool create from a conversation: guards', () => {
  const createdCase = {
    id: 'case-new-1',
    title: 'Case from chat',
    description: 'desc',
    status: 'open',
    severity: 'low',
    owner: 'securitySolution',
    tags: [],
    assignees: [],
    totalAlerts: 0,
    totalComment: 0,
    connector: { id: 'none', name: 'none', type: '.none', fields: null },
    created_at: '2026-01-01T00:00:00.000Z',
    updated_at: null,
    settings: { syncAlerts: true },
  };

  const buildToolContext = () =>
    ({
      request: httpServerMock.createKibanaRequest(),
      spaceId: 'default',
      logger: loggingSystemMock.createLogger(),
      attachments: {
        getAll: jest.fn().mockReturnValue([]),
        getActive: jest.fn().mockReturnValue([]),
        add: jest.fn().mockResolvedValue({ id: 'att-1' }),
      },
      events: { sendUiEvent: jest.fn() },
      runContext: {
        stack: [
          { type: 'agent', agentId: 'alertzero', agentName: 'AlertZero', conversationId: 'conv-1' },
        ],
      },
    }) as unknown as ToolHandlerContext;

  const getAgentBuilderStart = jest.fn().mockResolvedValue({
    conversations: {
      getScopedClient: jest.fn().mockResolvedValue({
        get: jest.fn().mockResolvedValue({ id: 'conv-1', title: 'Chat title' }),
      }),
    },
  } as unknown as AgentBuilderPluginStart);

  it('rejects before creating the case when attachments are disabled', async () => {
    const casesClient = createCasesClientMock();
    const tool = manageCasesTool(
      jest.fn().mockResolvedValue(casesClient),
      false,
      false,
      getAgentBuilderStart
    );

    await expect(
      tool.handler(
        { mode: 'create', owner: 'securitySolution', from_current_conversation: true } as never,
        buildToolContext()
      )
    ).rejects.toThrow('xpack.cases.attachments');
    expect(casesClient.cases.create).not.toHaveBeenCalled();
  });

  it('returns the created case and the failure when the conversation cannot be attached', async () => {
    const casesClient = createCasesClientMock();
    casesClient.cases.create.mockResolvedValue(createdCase as never);
    casesClient.attachments.bulkCreateAndGetCase.mockRejectedValue(new Error('Unauthorized'));
    const tool = manageCasesTool(
      jest.fn().mockResolvedValue(casesClient),
      false,
      true,
      getAgentBuilderStart
    );

    const result = (await tool.handler(
      { mode: 'create', owner: 'securitySolution', from_current_conversation: true } as never,
      buildToolContext()
    )) as unknown as { results: Array<{ data: Record<string, unknown> }> };

    expect(casesClient.cases.create).toHaveBeenCalledTimes(1);
    expect(result.results[0].data.case).toEqual(expect.objectContaining({ id: 'case-new-1' }));
    expect(result.results[0].data.chat_attachment_error).toContain('Unauthorized');
  });
});
