/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { CHAT_ATTACHMENT_TYPE } from '../../../../constants';
import { ChatAttachmentMetadataSchema, ChatAttachmentPayloadSchema } from './v2';

describe('ChatAttachment v2 schemas', () => {
  it('validates minimal metadata and full metadata', () => {
    expect(ChatAttachmentMetadataSchema.safeParse({}).success).toBe(true);
    expect(
      ChatAttachmentMetadataSchema.safeParse({
        title: 'Suspicious login investigation',
        agentId: 'alertzero-triage-agent',
        templateId: 'investigation',
      }).success
    ).toBe(true);
  });

  it('rejects metadata with overly long agentId or unknown fields', () => {
    expect(
      ChatAttachmentMetadataSchema.safeParse({
        agentId: 'a'.repeat(300),
      }).success
    ).toBe(false);
    expect(
      ChatAttachmentMetadataSchema.safeParse({
        unexpected: true,
      }).success
    ).toBe(false);
  });

  it('validates a chat attachment payload', () => {
    const parsed = ChatAttachmentPayloadSchema.safeParse({
      type: CHAT_ATTACHMENT_TYPE,
      attachmentId: 'conv-123',
      owner: 'securitySolution',
      metadata: {
        title: 'Triage chat',
        templateId: 'investigation',
      },
    });
    expect(parsed.success).toBe(true);
  });

  it('rejects a chat attachment payload without attachmentId or with wrong type', () => {
    expect(
      ChatAttachmentPayloadSchema.safeParse({
        type: CHAT_ATTACHMENT_TYPE,
        owner: 'securitySolution',
      }).success
    ).toBe(false);

    expect(
      ChatAttachmentPayloadSchema.safeParse({
        type: 'security.alert',
        attachmentId: 'conv-123',
        owner: 'securitySolution',
      }).success
    ).toBe(false);
  });
});
