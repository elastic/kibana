/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { z } from '@kbn/zod/v4';
import { coreMock, httpServerMock, loggingSystemMock } from '@kbn/core/server/mocks';
import type { AvailabilityContext } from '@kbn/agent-builder-server';
import type { ToolHandlerContext } from '@kbn/agent-builder-server/tools';
import { createCasesClientMock, type CasesClientMock } from '../../client/mocks';
import type { UnifiedAttachmentTypeRegistry } from '../../attachment_framework/unified_attachment_registry';
import { manageAttachmentsTool } from './manage_attachments_tool';
import { makeCoreWithSolution } from '../utils/mock_core_with_solution';
import { createCasesToolAvailability } from '../utils/get_cases_tool_availability';

const buildMockAttachments = () => ({
  add: jest.fn().mockResolvedValue({ id: 'att-1' }),
  getActive: jest.fn().mockReturnValue([]),
  getAll: jest.fn().mockReturnValue([]),
  get: jest.fn(),
  delete: jest.fn(),
  update: jest.fn(),
  list: jest.fn(),
});

const buildToolContext = (attachments = buildMockAttachments()): ToolHandlerContext =>
  ({
    request: httpServerMock.createKibanaRequest(),
    spaceId: 'default',
    logger: loggingSystemMock.createLogger(),
    attachments,
    events: { sendUiEvent: jest.fn() },
  }) as unknown as ToolHandlerContext;

const buildRegistry = (
  entries: Array<{ id: string; schema?: z.ZodType }>
): UnifiedAttachmentTypeRegistry =>
  ({ list: () => entries }) as unknown as UnifiedAttachmentTypeRegistry;

const commentSchema = z.object({
  type: z.literal('comment'),
  owner: z.string(),
  data: z.object({ content: z.string() }),
});

describe('manageAttachmentsTool', () => {
  let casesClient: CasesClientMock;

  beforeEach(() => {
    casesClient = createCasesClientMock();
  });

  const buildTool = (registry: UnifiedAttachmentTypeRegistry, enabled: boolean) => {
    return manageAttachmentsTool(jest.fn().mockResolvedValue(casesClient), registry, enabled);
  };

  it('has the correct tool id', () => {
    const tool = buildTool(buildRegistry([]), true);
    expect(tool.id).toBe('platform.core.cases.manage_attachments');
  });

  it('has destructive write annotations', () => {
    const tool = buildTool(buildRegistry([]), true);
    expect(tool.annotations).toEqual({
      title: 'Manage Case Attachments',
      readOnlyHint: false,
      destructiveHint: true,
      idempotentHint: false,
      openWorldHint: false,
    });
  });

  it('does not include get_all in mode enum', () => {
    const tool = buildTool(buildRegistry([]), true);
    const modeDescription = tool.schema.shape.mode.description ?? '';
    expect(modeDescription).not.toContain('get_all');
  });

  it('surfaces registered authorable type ids in the attachments field description', () => {
    const dashboardSchema = z.object({ type: z.literal('dashboard'), owner: z.string() });
    const tool = buildTool(
      buildRegistry([
        { id: 'comment', schema: commentSchema },
        { id: 'dashboard', schema: dashboardSchema },
      ]),
      true
    );
    const description = tool.schema.shape.attachments.description ?? '';
    expect(description).toContain('comment');
    expect(description).toContain('dashboard');
  });

  it('throws when add_attachments is called with attachments disabled', async () => {
    const tool = buildTool(buildRegistry([{ id: 'comment', schema: commentSchema }]), false);
    await expect(
      tool.handler(
        { mode: 'add_attachments', case_id: 'case-1', attachments: [{ type: 'comment' }] } as never,
        buildToolContext()
      )
    ).rejects.toThrow(/disabled/i);
  });

  it('throws when no authorable attachment types are registered', async () => {
    const tool = buildTool(buildRegistry([]), true);
    await expect(
      tool.handler(
        { mode: 'add_attachments', case_id: 'case-1', attachments: [{ type: 'comment' }] } as never,
        buildToolContext()
      )
    ).rejects.toThrow(/no authorable attachment types/i);
  });

  it('deletes attachments through the cases client without emitting a case', async () => {
    const attachments = buildMockAttachments();
    const tool = buildTool(buildRegistry([]), true);

    const result = await tool.handler(
      { mode: 'delete_attachments', case_id: 'case-1', ids: ['a-1', 'a-2'] } as never,
      buildToolContext(attachments)
    );

    expect(casesClient.attachments.bulkDelete).toHaveBeenCalledWith({
      caseId: 'case-1',
      savedObjectIds: ['a-1', 'a-2'],
    });
    expect(attachments.add).not.toHaveBeenCalled();
    expect(result).toEqual({
      results: [{ type: 'other', data: { case_id: 'case-1', ids: ['a-1', 'a-2'] } }],
    });
  });

  it('passes include_related to the cases client', async () => {
    const tool = buildTool(buildRegistry([]), true);

    await tool.handler(
      {
        mode: 'delete_attachments',
        case_id: 'case-1',
        ids: ['a-1'],
        include_related: false,
      } as never,
      buildToolContext()
    );

    expect(casesClient.attachments.bulkDelete).toHaveBeenCalledWith({
      caseId: 'case-1',
      savedObjectIds: ['a-1'],
      includeRelated: false,
    });
  });

  it('throws when a deletion fails', async () => {
    casesClient.attachments.bulkDelete.mockRejectedValue(new Error('Forbidden'));
    const tool = buildTool(buildRegistry([]), true);

    await expect(
      tool.handler(
        { mode: 'delete_attachments', case_id: 'case-1', ids: ['a-1'] } as never,
        buildToolContext()
      )
    ).rejects.toThrow('Attachments could not be deleted on case "case-1": a-1. Reason: Forbidden');
  });

  it('rejects delete_attachments without ids before calling the cases client', async () => {
    const tool = buildTool(buildRegistry([]), true);

    await expect(
      tool.handler({ mode: 'delete_attachments', case_id: 'case-1' } as never, buildToolContext())
    ).rejects.toThrow(/ids/);
    expect(casesClient.attachments.bulkDelete).not.toHaveBeenCalled();
  });

  it('bulk-creates attachments and emits a case attachment when enabled', async () => {
    const theCase = {
      id: 'case-1',
      title: 'Test Case',
      description: 'desc',
      status: 'open',
      severity: 'low',
      owner: 'securitySolution',
      tags: [],
      assignees: [],
      totalAlerts: 0,
      totalComment: 1,
      connector: { id: 'none', name: 'none', type: '.none', fields: null },
      created_at: '2026-01-01T00:00:00.000Z',
      updated_at: null,
    };
    casesClient.cases.get.mockResolvedValue(theCase as never);
    casesClient.attachments.bulkCreateAndGetCase.mockResolvedValue(theCase as never);

    const attachments = buildMockAttachments();
    const tool = buildTool(buildRegistry([{ id: 'comment', schema: commentSchema }]), true);
    const result = await tool.handler(
      {
        mode: 'add_attachments',
        case_id: 'case-1',
        attachments: [{ type: 'comment', data: { content: 'hi' } }],
      } as never,
      buildToolContext(attachments)
    );

    expect(casesClient.attachments.bulkCreateAndGetCase).toHaveBeenCalledWith({
      caseId: 'case-1',
      attachments: [{ type: 'comment', data: { content: 'hi' }, owner: 'securitySolution' }],
    });
    expect(attachments.add).toHaveBeenCalledTimes(1);
    const { results } = result as unknown as { results: Array<{ data: Record<string, unknown> }> };
    expect(results[0].data.attachment_ids).toEqual(['att-1']);
  });

  it('attaches current conversation with alerts_only expansion_mode via attach_chat mode', async () => {
    const theCase = {
      id: 'case-existing-1',
      title: 'Existing Case',
      description: 'desc',
      status: 'open',
      severity: 'medium',
      owner: 'securitySolution',
      tags: [],
      assignees: [],
      totalAlerts: 1,
      totalComment: 1,
      connector: { id: 'none', name: 'none', type: '.none', fields: null },
      created_at: '2026-01-01T00:00:00.000Z',
      updated_at: null,
    };
    casesClient.cases.get.mockResolvedValue(theCase as never);
    casesClient.attachments.bulkCreateAndGetCase.mockResolvedValue(theCase as never);

    const attachments = buildMockAttachments();
    const getCasesClient = jest.fn().mockResolvedValue(casesClient);
    const tool = manageAttachmentsTool(
      getCasesClient,
      buildRegistry([{ id: 'comment', schema: commentSchema }]),
      true
    );
    const toolContext = {
      ...buildToolContext(attachments),
      runContext: {
        stack: [
          {
            type: 'agent',
            agentId: 'alertzero',
            agentName: 'AlertZero',
            conversationId: 'conv-42',
          },
        ],
      },
    } as unknown as ToolHandlerContext;

    const result = await tool.handler(
      {
        mode: 'attach_chat',
        case_id: 'case-existing-1',
        expansion_mode: 'alerts_only',
      } as never,
      toolContext
    );

    expect(casesClient.attachments.bulkCreateAndGetCase).toHaveBeenCalledWith({
      caseId: 'case-existing-1',
      attachments: [
        {
          type: 'chat',
          owner: 'securitySolution',
          attachmentId: 'conv-42',
        },
      ],
      chatExpansionMode: 'alerts_only',
      liveChatAttachments: { conversationId: 'conv-42', attachments: [] },
    });
    expect(getCasesClient).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({
        actionSource: expect.objectContaining({ type: 'agent', id: 'alertzero' }),
      })
    );
    expect(attachments.add).toHaveBeenCalledTimes(1);
    const { results } = result as unknown as { results: Array<{ data: Record<string, unknown> }> };
    expect(results[0].data.attachment_ids).toEqual(['att-1']);
  });

  it('does not overlay the running conversation attachments when attaching a different conversation', async () => {
    const theCase = { id: 'case-1', owner: 'securitySolution' };
    casesClient.cases.get.mockResolvedValue(theCase as never);
    casesClient.attachments.bulkCreateAndGetCase.mockResolvedValue({
      ...theCase,
      title: 't',
      description: 'd',
      status: 'open',
      severity: 'low',
      tags: [],
      assignees: [],
      totalAlerts: 0,
      totalComment: 0,
      connector: { id: 'none', name: 'none', type: '.none', fields: null },
      created_at: '2026-01-01T00:00:00.000Z',
      updated_at: null,
    } as never);
    const tool = manageAttachmentsTool(
      jest.fn().mockResolvedValue(casesClient),
      buildRegistry([{ id: 'comment', schema: commentSchema }]),
      true
    );
    const toolContext = {
      ...buildToolContext(buildMockAttachments()),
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
      { mode: 'attach_chat', case_id: 'case-1', conversation_id: 'conv-other' } as never,
      toolContext
    );

    const [args] = casesClient.attachments.bulkCreateAndGetCase.mock.calls[0];
    expect(args.liveChatAttachments).toBeUndefined();
    expect(args).toEqual(
      expect.objectContaining({
        caseId: 'case-1',
        chatExpansionMode: 'all',
        attachments: [{ type: 'chat', attachmentId: 'conv-other', owner: 'securitySolution' }],
      })
    );
  });

  it('overlays the live attachments when attaching the running conversation with the requested expansion mode', async () => {
    const theCase = { id: 'case-1', owner: 'securitySolution' };
    casesClient.cases.get.mockResolvedValue(theCase as never);
    casesClient.attachments.bulkCreateAndGetCase.mockResolvedValue({
      ...theCase,
      title: 't',
      description: 'd',
      status: 'open',
      severity: 'low',
      tags: [],
      assignees: [],
      totalAlerts: 0,
      totalComment: 0,
      connector: { id: 'none', name: 'none', type: '.none', fields: null },
      created_at: '2026-01-01T00:00:00.000Z',
      updated_at: null,
    } as never);
    const tool = manageAttachmentsTool(
      jest.fn().mockResolvedValue(casesClient),
      buildRegistry([{ id: 'comment', schema: commentSchema }]),
      true
    );
    const liveAttachments = buildMockAttachments();
    const toolContext = {
      ...buildToolContext(liveAttachments),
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
      { mode: 'attach_chat', case_id: 'case-1', expansion_mode: 'alerts_only' } as never,
      toolContext
    );

    expect(casesClient.attachments.bulkCreateAndGetCase).toHaveBeenCalledWith(
      expect.objectContaining({
        chatExpansionMode: 'alerts_only',
        liveChatAttachments: { conversationId: 'conv-cur', attachments: expect.anything() },
      })
    );
  });
});

// ---------------------------------------------------------------------------
// Tests: availability
// ---------------------------------------------------------------------------

describe('manageAttachmentsTool availability', () => {
  it('returns unavailable for es solution', async () => {
    const coreSetup = makeCoreWithSolution('es');
    const availability = createCasesToolAvailability(coreSetup, loggingSystemMock.createLogger());
    const tool = {
      ...manageAttachmentsTool(jest.fn(), buildRegistry([]), true),
      availability,
    };
    const request = httpServerMock.createKibanaRequest();
    const result = await tool.availability!.handler({ request } as AvailabilityContext);
    expect(result).toEqual({ status: 'unavailable', reason: expect.any(String) });
  });

  it('returns available for security solution', async () => {
    const coreSetup = makeCoreWithSolution('security');
    const availability = createCasesToolAvailability(coreSetup, loggingSystemMock.createLogger());
    const tool = {
      ...manageAttachmentsTool(jest.fn(), buildRegistry([]), true),
      availability,
    };
    const request = httpServerMock.createKibanaRequest();
    const result = await tool.availability!.handler({ request } as AvailabilityContext);
    expect(result).toEqual({ status: 'available' });
  });

  it('cacheMode is space', () => {
    const coreSetup = coreMock.createSetup();
    coreSetup.getStartServices.mockResolvedValue([coreMock.createStart(), {}, {}]);
    const availability = createCasesToolAvailability(coreSetup, loggingSystemMock.createLogger());
    const tool = {
      ...manageAttachmentsTool(jest.fn(), buildRegistry([]), true),
      availability,
    };
    expect(tool.availability?.cacheMode).toBe('space');
  });
});
