/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { VersionedAttachment } from '@kbn/agent-builder-common/attachments';
import {
  AttachmentType,
  CHAT_ATTACHMENT_BINARIES_FILE_KIND,
  CHAT_ATTACHMENT_IMAGES_FILE_KIND,
} from '@kbn/agent-builder-common/attachments';
import { isConversationNotFoundError, isThread } from '@kbn/agent-builder-common';
import type { FileUploaderCandidate } from '@kbn/agent-builder-server/attachments';
import { isFileUploader } from '@kbn/agent-builder-server/attachments';
import { FileNotFoundError, type FileServiceStart } from '@kbn/files-plugin/server';
import type { ConversationClient } from '../conversation';

type ChatFile = Awaited<ReturnType<FileServiceStart['getById']>>;

const CHAT_FILE_KINDS: readonly string[] = [
  CHAT_ATTACHMENT_IMAGES_FILE_KIND,
  CHAT_ATTACHMENT_BINARIES_FILE_KIND,
];

const FILE_ATTACHMENT_TYPES: readonly string[] = [AttachmentType.image, AttachmentType.binary];

const holdsFile = (attachments: VersionedAttachment[] | undefined, fileId: string): boolean =>
  (attachments ?? []).some(
    ({ type, versions }) =>
      FILE_ATTACHMENT_TYPES.includes(type) &&
      versions.some(({ data }) => (data as { file_id?: string } | undefined)?.file_id === fileId)
  );

const getConversationIfAllowed = async (
  conversationClient: ConversationClient,
  conversationId: string
) => {
  try {
    return await conversationClient.get(conversationId);
  } catch (error) {
    if (isConversationNotFoundError(error)) {
      return undefined;
    }
    throw error;
  }
};

const isFileInConversation = async ({
  getConversationClient,
  conversationId,
  fileId,
}: {
  getConversationClient: () => Promise<ConversationClient>;
  conversationId: string;
  fileId: string;
}): Promise<boolean> => {
  const conversationClient = await getConversationClient();
  const conversation = await getConversationIfAllowed(conversationClient, conversationId);
  if (!conversation) {
    return false;
  }
  if (holdsFile(conversation.attachments, fileId)) {
    return true;
  }
  // A thread shows the attachments of its parent.
  if (!isThread(conversation)) {
    return false;
  }
  const parent = await getConversationIfAllowed(
    conversationClient,
    conversation.parent_conversation.id
  );
  return holdsFile(parent?.attachments, fileId);
};

/**
 * Returns the chat file when the user may read it: they uploaded it, or they can open the
 * conversation and the conversation holds the file. Otherwise returns undefined.
 */
export const getReadableChatFile = async ({
  fileId,
  conversationId,
  fileService,
  getConversationClient,
  user,
}: {
  fileId: string;
  conversationId?: string;
  fileService: FileServiceStart;
  /** Called only when the conversation must be checked: creating the client costs an ES call. */
  getConversationClient: () => Promise<ConversationClient>;
  user: FileUploaderCandidate | null;
}): Promise<ChatFile | undefined> => {
  let file: ChatFile;
  try {
    file = await fileService.getById({ id: fileId });
  } catch (error) {
    if (error instanceof FileNotFoundError) {
      return undefined;
    }
    throw error;
  }

  // A file without uploaded content has nothing to read.
  if (!CHAT_FILE_KINDS.includes(file.data.fileKind) || file.data.status !== 'READY') {
    return undefined;
  }

  if (isFileUploader({ uploader: file.data.user, user })) {
    return file;
  }

  if (
    conversationId !== undefined &&
    (await isFileInConversation({ getConversationClient, conversationId, fileId }))
  ) {
    return file;
  }

  return undefined;
};
