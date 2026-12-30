/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { loggingSystemMock } from '@kbn/core-logging-server-mocks';
import type { Conversation } from '@kbn/agent-builder-common';
import type { VersionedAttachment } from '@kbn/agent-builder-common/attachments';
import type { AnalyticsService } from '../../../telemetry';
import { createEmptyConversation } from '../../../test_utils/conversations';
import {
  CONVERSATION_SIZE_WARNING_BYTES,
  estimateJsonBytes,
  reportConversationSize,
} from './report_conversation_size';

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

describe('estimateJsonBytes', () => {
  it.each([
    ['a string', 'hello'],
    ['a multi-byte string', 'é😀'],
    ['numbers, booleans and null', [1, -2.5, true, false, null]],
    ['empty containers', { list: [], record: {} }],
    ['nested values', { a: [{ b: 'c' }, { d: [1, 2, 3] }], e: { f: null } }],
    ['undefined properties, which JSON drops', { a: 1, b: undefined }],
    ['undefined items, which JSON writes as null', [undefined, 1]],
  ])('matches the serialized size of %s', (_, value) => {
    expect(estimateJsonBytes(value)).toBe(jsonBytes(value));
  });

  it('counts nothing for undefined', () => {
    expect(estimateJsonBytes(undefined)).toBe(0);
  });
});

describe('reportConversationSize', () => {
  const logger = loggingSystemMock.createLogger();
  let analyticsService: jest.Mocked<Pick<AnalyticsService, 'reportConversationSize'>>;

  const report = (conversation: Conversation) =>
    reportConversationSize({
      conversation,
      agentId: 'agent-1',
      executionId: 'exec-1',
      analyticsService: analyticsService as unknown as AnalyticsService,
      logger,
    });

  beforeEach(() => {
    jest.clearAllMocks();
    analyticsService = { reportConversationSize: jest.fn() };
  });

  it('reports the size of each part of the conversation', () => {
    const attachments = [attachment(['one', 'two'])];
    const conversation = { ...createEmptyConversation({ id: 'conv-1' }), attachments };

    report(conversation);

    const [params] = analyticsService.reportConversationSize.mock.calls[0];
    expect(params).toEqual({
      agentId: 'agent-1',
      conversationId: 'conv-1',
      executionId: 'exec-1',
      roundCount: 0,
      attachmentVersionCount: 2,
      size: expect.objectContaining({ attachments: jsonBytes(attachments) }),
    });
    const { total, ...parts } = params.size;
    expect(total).toBe(Object.values(parts).reduce((sum, bytes) => sum + bytes, 0));
    expect(logger.warn).not.toHaveBeenCalled();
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
    analyticsService.reportConversationSize.mockImplementation(() => {
      throw new Error('boom');
    });
    expect(() => report(createEmptyConversation({ id: 'conv-1' }))).not.toThrow();
  });
});
