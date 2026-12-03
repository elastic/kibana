/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { i18n } from '@kbn/i18n';
import numeral from '@elastic/numeral';
import type { ToastInput } from '@kbn/core/public';
import {
  MAX_TEXT_FILE_BYTES,
  TEXT_FILE_MIME_BY_EXTENSION,
  getCanonicalTextFileMime,
} from '@kbn/agent-builder-common/attachments';
import type { TextFileAttachmentData } from '@kbn/agent-builder-common/attachments';
import type { ScopedFilesClient } from '@kbn/files-plugin/public';

const FORMATTED_MAX_SIZE = numeral(MAX_TEXT_FILE_BYTES).format('0.[0] b');
const SUPPORTED_EXTENSIONS = Object.keys(TEXT_FILE_MIME_BY_EXTENSION)
  .map((extension) => `.${extension}`)
  .join(', ');

const labels = {
  invalidType: i18n.translate('xpack.agentBuilder.uploadTextFile.invalidType', {
    defaultMessage: 'Unsupported file type. Supported types: {types}.',
    values: { types: SUPPORTED_EXTENSIONS },
  }),
  tooLarge: i18n.translate('xpack.agentBuilder.uploadTextFile.tooLarge', {
    defaultMessage: 'File is too large. Maximum size is {maxSize}.',
    values: { maxSize: FORMATTED_MAX_SIZE },
  }),
  uploadError: i18n.translate('xpack.agentBuilder.uploadTextFile.uploadError', {
    defaultMessage: 'Could not upload the file.',
  }),
};

/**
 * Validates a File, uploads it to the Files service, and returns the attachment data to stage.
 * Returns `undefined` when the file was rejected, the upload failed, or the upload was aborted —
 * the caller then leaves nothing staged.
 */
export const uploadTextFile = async ({
  file,
  filesClient,
  addErrorToast,
  abortSignal,
}: {
  file: File;
  filesClient: ScopedFilesClient;
  addErrorToast: (input: ToastInput) => void;
  abortSignal?: AbortSignal;
}): Promise<TextFileAttachmentData | undefined> => {
  // The extension is authoritative: browsers report '' or vendor MIME types for these files.
  const mimeType = getCanonicalTextFileMime(file.name);
  if (!mimeType) {
    addErrorToast({ title: labels.invalidType });
    return undefined;
  }

  if (file.size > MAX_TEXT_FILE_BYTES) {
    addErrorToast({ title: labels.tooLarge });
    return undefined;
  }

  try {
    const { file: fileEntry } = await filesClient.create({ name: file.name, mimeType });
    await filesClient.upload({
      id: fileEntry.id,
      body: file,
      contentType: mimeType,
      abortSignal,
      selfDestructOnAbort: true,
    });

    if (abortSignal?.aborted) return undefined;

    return {
      file_id: fileEntry.id,
      name: file.name,
      mime_type: mimeType,
      size: file.size,
    };
  } catch (err: unknown) {
    if (abortSignal?.aborted) return undefined;
    addErrorToast({ title: labels.uploadError });
    return undefined;
  }
};
