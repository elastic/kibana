/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { AttachmentType, type TextFileAttachmentData } from '@kbn/agent-builder-common/attachments';
import type {
  AttachmentReadContext,
  AttachmentStateManager,
} from '@kbn/agent-builder-server/attachments';

export type ReadTextFileResult =
  | { ok: true; content: string; fileName: string }
  | { ok: false; error: string };

/**
 * Reads an active `text_file` attachment. Refuses other attachment types, and files whose
 * canonical MIME type (set server-side by text_file.validate) differs from `expectedMimeType`,
 * before downloading anything.
 */
export const readTextFileAttachment = async (
  attachments: AttachmentStateManager,
  attachmentId: string,
  context: AttachmentReadContext,
  { expectedMimeType, expectedText }: { expectedMimeType: string; expectedText: string }
): Promise<ReadTextFileResult> => {
  const record = attachments.getAttachmentRecord(attachmentId);
  const snapshot = attachments.get(attachmentId);
  if (!record || record.active === false || snapshot?.type !== AttachmentType.textFile) {
    return { ok: false, error: `No uploaded file with id ${attachmentId}` };
  }
  const { name, mime_type: mimeType } = snapshot.data.data as TextFileAttachmentData;
  if (mimeType !== expectedMimeType) {
    return { ok: false, error: `${name} is not ${expectedText}.` };
  }
  try {
    return {
      ok: true,
      fileName: name,
      content: await attachments.readContent(attachmentId, context),
    };
  } catch (error) {
    return {
      ok: false,
      error: `Failed to read ${name}: ${error instanceof Error ? error.message : String(error)}`,
    };
  }
};
