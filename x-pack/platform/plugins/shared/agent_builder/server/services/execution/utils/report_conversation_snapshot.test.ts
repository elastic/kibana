/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { loggingSystemMock } from '@kbn/core-logging-server-mocks';
import {
  ConversationParentRelation,
  ConversationRoundStepType,
  ToolResultType,
} from '@kbn/agent-builder-common';
import type { Conversation, ToolCallStep, ToolResult } from '@kbn/agent-builder-common';
import type { VersionedAttachment } from '@kbn/agent-builder-common/attachments';
import type { AnalyticsService } from '../../../telemetry';
import { createEmptyConversation, createRound } from '../../../test_utils/conversations';
import { roundToEvents } from '../../conversation/client/rounds_to_events';
import {
  enforceResultSizeLimit,
  MAX_TOOL_RESULT_BYTES,
} from '../runner/utils/enforce_result_size_limit';
import {
  CONVERSATION_SIZE_WARNING_BYTES,
  reportConversationSnapshot,
} from './report_conversation_snapshot';

const jsonBytes = (value: unknown): number => Buffer.byteLength(JSON.stringify(value), 'utf8');

const attachment = (contents: string[]): VersionedAttachment => ({
  id: 'attachment-1',
  type: 'text',
  active: true,
  current_version: contents.length,
  versions: contents.map((content, index) => ({
    version: index + 1,
    data: { content },
    created_at: '2026-01-01T00:00:00.000Z',
    content_hash: `hash-${index}`,
  })),
});

const textResult = (content: string): ToolResult => ({
  tool_result_id: 'result-1',
  type: ToolResultType.other,
  data: { content },
});

const toolCall = (results: ToolResult[]): ToolCallStep => ({
  type: ConversationRoundStepType.toolCall,
  tool_call_id: 'call-1',
  tool_id: 'my_tool',
  params: {},
  results,
});

describe('reportConversationSnapshot', () => {
  const logger = loggingSystemMock.createLogger();
  let analyticsService: jest.Mocked<Pick<AnalyticsService, 'reportConversationSnapshot'>>;

  const report = (conversation: Conversation) => {
    reportConversationSnapshot({
      conversation,
      agentId: 'agent-1',
      executionId: 'exec-1',
      outcome: 'responded',
      analyticsService: analyticsService as unknown as AnalyticsService,
      logger,
    });
    return analyticsService.reportConversationSnapshot.mock.calls[0]?.[0];
  };

  beforeEach(() => {
    jest.clearAllMocks();
    analyticsService = { reportConversationSnapshot: jest.fn() };
  });

  it('reports the serialized size of each part, and nothing for a missing part', () => {
    const conversation: Conversation = {
      ...createEmptyConversation({ id: 'conv-1' }),
      rounds: [createRound({ input: { message: 'quotes " and\nnewlines, é😀' } })],
      attachments: [attachment(['one', 'two'])],
    };

    const snapshot = report(conversation);

    expect(snapshot).toEqual({
      agentId: 'agent-1',
      conversationId: 'conv-1',
      parentConversation: undefined,
      executionId: 'exec-1',
      outcome: 'responded',
      roundCount: 1,
      eventCount: 0,
      attachmentVersionCount: 2,
      toolResults: { callCount: 0, truncatedCount: 0, totalBytes: 0, maxBytes: 0 },
      size: {
        rounds: jsonBytes(conversation.rounds),
        events: 0,
        attachments: jsonBytes(conversation.attachments),
        state: 0,
        total: jsonBytes(conversation.rounds) + jsonBytes(conversation.attachments),
      },
    });
    expect(logger.warn).not.toHaveBeenCalled();
  });

  it('reports the number and size of the timeline events', () => {
    const conversation = createEmptyConversation({ id: 'conv-1' });
    const events = roundToEvents(createRound({ id: 'round-1' }), conversation);

    const snapshot = report({ ...conversation, events });

    expect(events.length).toBeGreaterThan(0);
    expect(snapshot.eventCount).toBe(events.length);
    expect(snapshot.size.events).toBe(jsonBytes(events));
  });

  it('reports what the tool calls of the rounds add up to', () => {
    const small = [textResult('small')];
    const large = [textResult('x'.repeat(5_000)), textResult('y'.repeat(5_000))];
    const { results: cut } = enforceResultSizeLimit([
      textResult('z'.repeat(MAX_TOOL_RESULT_BYTES + 1)),
    ]);

    const snapshot = report({
      ...createEmptyConversation({ id: 'conv-1' }),
      rounds: [
        createRound({ id: 'round-1', steps: [toolCall(small), toolCall(large)] }),
        createRound({ id: 'round-2', steps: [toolCall(cut)] }),
      ],
    });

    expect(snapshot.toolResults).toEqual({
      callCount: 3,
      truncatedCount: 1,
      totalBytes: jsonBytes(small) + jsonBytes(large) + jsonBytes(cut),
      maxBytes: jsonBytes(cut),
    });
  });

  it('reports the parent of a thread', () => {
    const parentConversation = { id: 'parent-1', relation: ConversationParentRelation.thread };

    const snapshot = report({
      ...createEmptyConversation({ id: 'conv-1' }),
      parent_conversation: parentConversation,
    });

    expect(snapshot.parentConversation).toEqual(parentConversation);
  });

  it('warns about a very large conversation without logging its content', () => {
    const secret = 'secret'.repeat(Math.ceil(CONVERSATION_SIZE_WARNING_BYTES / 6));

    report({
      ...createEmptyConversation({ id: 'conv-1' }),
      attachments: [attachment([secret])],
    });

    expect(logger.warn).toHaveBeenCalledTimes(1);
    const [message] = logger.warn.mock.calls[0];
    expect(message).toContain('conv-1');
    expect(message).toContain('attachments=');
    expect(message).not.toContain('secret');
  });

  it('never throws', () => {
    analyticsService.reportConversationSnapshot.mockImplementation(() => {
      throw new Error('boom');
    });
    expect(() => report(createEmptyConversation({ id: 'conv-1' }))).not.toThrow();
  });
});
