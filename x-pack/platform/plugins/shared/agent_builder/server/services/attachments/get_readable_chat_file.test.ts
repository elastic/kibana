/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import {
  AttachmentType,
  CHAT_ATTACHMENT_BINARIES_FILE_KIND,
  CHAT_ATTACHMENT_IMAGES_FILE_KIND,
} from '@kbn/agent-builder-common/attachments';
import {
  ConversationParentRelation,
  createConversationNotFoundError,
} from '@kbn/agent-builder-common';
import { FileNotFoundError, type FileServiceStart } from '@kbn/files-plugin/server';
import type { ConversationClient } from '../conversation';
import { getReadableChatFile } from './get_readable_chat_file';

const alice = { username: 'alice', profile_uid: 'u_alice' };
const bob = { username: 'bob', profile_uid: 'u_bob' };

const imageAttachment = (fileId: string) => ({
  id: 'a-1',
  type: AttachmentType.image,
  current_version: 1,
  versions: [{ version: 1, data: { file_id: fileId }, created_at: '', content_hash: '' }],
});

const createFileService = ({
  fileKind = CHAT_ATTACHMENT_IMAGES_FILE_KIND,
  uploader = { id: 'u_alice', name: 'alice' },
  status = 'READY',
}: { fileKind?: string; uploader?: { id?: string; name?: string }; status?: string } = {}) => {
  const file = { id: 'file-abc', data: { fileKind, user: uploader, status } };
  const getById = jest.fn(async () => file);
  return { fileService: { getById } as unknown as FileServiceStart, file, getById };
};

const createConversationClient = (conversations: Record<string, object>) => {
  const get = jest.fn(async (id: string) => {
    const conversation = conversations[id];
    if (!conversation) {
      throw createConversationNotFoundError({ conversationId: id });
    }
    return conversation;
  });
  const conversationClient = { get } as unknown as ConversationClient;
  const getConversationClient = jest.fn(async () => conversationClient);
  return { getConversationClient, get };
};

describe('getReadableChatFile', () => {
  it('returns the file to its uploader, without a conversation', async () => {
    const { fileService, file } = createFileService();
    const { getConversationClient, get } = createConversationClient({});

    const result = await getReadableChatFile({
      fileId: 'file-abc',
      fileService,
      getConversationClient,
      user: alice,
    });

    expect(result).toBe(file);
    expect(get).not.toHaveBeenCalled();
  });

  it('does not create a conversation client for the uploader, even with a conversation', async () => {
    const { fileService, file } = createFileService();
    const { getConversationClient } = createConversationClient({});

    const result = await getReadableChatFile({
      fileId: 'file-abc',
      conversationId: 'c1',
      fileService,
      getConversationClient,
      user: alice,
    });

    expect(result).toBe(file);
    expect(getConversationClient).not.toHaveBeenCalled();
  });

  it('returns the file to a member when the conversation holds it', async () => {
    const { fileService, file } = createFileService();
    const { getConversationClient } = createConversationClient({
      c1: { id: 'c1', attachments: [imageAttachment('file-abc')] },
    });

    const result = await getReadableChatFile({
      fileId: 'file-abc',
      conversationId: 'c1',
      fileService,
      getConversationClient,
      user: bob,
    });

    expect(result).toBe(file);
  });

  it('returns nothing when the user can not open the conversation', async () => {
    const { fileService } = createFileService();
    const { getConversationClient } = createConversationClient({});

    const result = await getReadableChatFile({
      fileId: 'file-abc',
      conversationId: 'c1',
      fileService,
      getConversationClient,
      user: bob,
    });

    expect(result).toBeUndefined();
  });

  it('returns nothing when the conversation does not hold the file', async () => {
    const { fileService } = createFileService();
    const { getConversationClient } = createConversationClient({
      c2: { id: 'c2', attachments: [imageAttachment('file-other')] },
    });

    const result = await getReadableChatFile({
      fileId: 'file-abc',
      conversationId: 'c2',
      fileService,
      getConversationClient,
      user: bob,
    });

    expect(result).toBeUndefined();
  });

  it('returns nothing to another user without a conversation', async () => {
    const { fileService } = createFileService();
    const { getConversationClient } = createConversationClient({});

    const result = await getReadableChatFile({
      fileId: 'file-abc',
      fileService,
      getConversationClient,
      user: bob,
    });

    expect(result).toBeUndefined();
  });

  it('returns the file in a thread when its parent holds the file', async () => {
    const { fileService, file } = createFileService();
    const { getConversationClient } = createConversationClient({
      thread: {
        id: 'thread',
        attachments: [],
        parent_conversation: { id: 'c1', relation: ConversationParentRelation.thread },
      },
      c1: { id: 'c1', attachments: [imageAttachment('file-abc')] },
    });

    const result = await getReadableChatFile({
      fileId: 'file-abc',
      conversationId: 'thread',
      fileService,
      getConversationClient,
      user: bob,
    });

    expect(result).toBe(file);
  });

  it('accepts a PDF file attached as binary', async () => {
    const { fileService, file } = createFileService({
      fileKind: CHAT_ATTACHMENT_BINARIES_FILE_KIND,
    });
    const { getConversationClient } = createConversationClient({
      c1: {
        id: 'c1',
        attachments: [{ ...imageAttachment('file-abc'), type: AttachmentType.binary }],
      },
    });

    const result = await getReadableChatFile({
      fileId: 'file-abc',
      conversationId: 'c1',
      fileService,
      getConversationClient,
      user: bob,
    });

    expect(result).toBe(file);
  });

  it('returns nothing for a file of another file kind, even to its uploader', async () => {
    const { fileService } = createFileService({ fileKind: 'cases' });
    const { getConversationClient } = createConversationClient({});

    const result = await getReadableChatFile({
      fileId: 'file-abc',
      fileService,
      getConversationClient,
      user: alice,
    });

    expect(result).toBeUndefined();
  });

  it('returns nothing when the content is not uploaded yet, even to its uploader', async () => {
    const { fileService } = createFileService({ status: 'AWAITING_UPLOAD' });
    const { getConversationClient } = createConversationClient({});

    const result = await getReadableChatFile({
      fileId: 'file-abc',
      fileService,
      getConversationClient,
      user: alice,
    });

    expect(result).toBeUndefined();
  });

  it('returns nothing when the file does not exist', async () => {
    const { fileService, getById } = createFileService();
    getById.mockRejectedValue(new FileNotFoundError('missing'));
    const { getConversationClient } = createConversationClient({});

    const result = await getReadableChatFile({
      fileId: 'file-abc',
      fileService,
      getConversationClient,
      user: alice,
    });

    expect(result).toBeUndefined();
  });

  it('passes other errors on', async () => {
    const { fileService, getById } = createFileService();
    getById.mockRejectedValue(new Error('ES unavailable'));
    const { getConversationClient } = createConversationClient({});

    await expect(
      getReadableChatFile({ fileId: 'file-abc', fileService, getConversationClient, user: alice })
    ).rejects.toThrow('ES unavailable');
  });
});
