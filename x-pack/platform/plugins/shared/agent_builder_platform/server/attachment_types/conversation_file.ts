/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { z, lazySchema } from '@kbn/zod/v4';
import {
  CONVERSATION_FILE_ATTACHMENT_TYPE,
  CONVERSATION_FILES_FILE_KIND,
  MAX_CONVERSATION_FILE_BYTES,
  isConversationFileMimeType,
} from '@kbn/agent-builder-common';
import type { AttachmentTypeDefinition } from '@kbn/agent-builder-server/attachments';
import { FileNotFoundError, type FilesStart } from '@kbn/files-plugin/server';

const conversationFileDataSchema = lazySchema(() => z.object({
  file_id: z.string().min(1).max(256),
  name: z.string().min(1).max(256),
  mime_type: z.string().min(1).max(256),
  size: z.number().int().nonnegative().max(MAX_CONVERSATION_FILE_BYTES),
}));

export type ConversationFileData = z.infer<typeof conversationFileDataSchema>;

/**
 * A durable file on a templated conversation. Bytes live in the Files plugin;
 * the attachment stores the reference.
 */
export const createConversationFileAttachmentType = ({
  getFilesPlugin,
}: {
  getFilesPlugin: () => Promise<FilesStart>;
}): AttachmentTypeDefinition<typeof CONVERSATION_FILE_ATTACHMENT_TYPE, ConversationFileData> => {
  return {
    id: CONVERSATION_FILE_ATTACHMENT_TYPE,
    validate: async (input, context) => {
      const parsed = conversationFileDataSchema.safeParse(input);
      if (!parsed.success) {
        return { valid: false, error: parsed.error.message };
      }
      if (!isConversationFileMimeType(parsed.data.mime_type)) {
        return { valid: false, error: 'This file type cannot be attached.' };
      }
      if (!context) {
        return { valid: false, error: 'missing request context' };
      }
      const files = await getFilesPlugin();
      const fileService = files.fileServiceFactory.asScoped(context.request);
      try {
        const file = await fileService.getById({ id: parsed.data.file_id });
        if (file.data.fileKind !== CONVERSATION_FILES_FILE_KIND) {
          return { valid: false, error: 'file not found' };
        }
      } catch (error) {
        if (error instanceof FileNotFoundError) {
          return { valid: false, error: 'file not found' };
        }
        throw error;
      }
      return { valid: true, data: parsed.data };
    },
    format: (attachment) => ({
      getRepresentation: () => ({
        type: 'text' as const,
        value: `File: ${attachment.data.name} (${attachment.data.mime_type})`,
      }),
    }),
    getAgentDescription: () =>
      'A file attached to this conversation. The text gives the file name and mime type only.',
    getTools: () => [],
  };
};
