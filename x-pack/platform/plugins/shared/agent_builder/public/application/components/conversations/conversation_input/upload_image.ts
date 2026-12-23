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
  AttachmentType,
  MAX_IMAGE_BYTES,
  MAX_IMAGES_PER_ROUND,
  SUPPORTED_IMAGE_MIME_TYPES,
} from '@kbn/agent-builder-common/attachments';
import type { ConversationAttachment } from '@kbn/agent-builder-common/attachments';
import type { ScopedFilesClient } from '@kbn/files-plugin/public';
import type { FileUploadFailureReason } from '@kbn/agent-builder-common';
import { reportFileRejected, reportFileUploadFinished, type ReportEvent } from './file_events';

const FORMATTED_MAX_SIZE = numeral(MAX_IMAGE_BYTES).format('0.[0] b');

const labels = {
  invalidType: i18n.translate('xpack.agentBuilder.uploadImage.invalidType', {
    defaultMessage: 'Only PNG and JPEG images are supported.',
  }),
  tooLarge: i18n.translate('xpack.agentBuilder.uploadImage.tooLarge', {
    defaultMessage: 'Image is too large. Maximum size is {maxSize}.',
    values: { maxSize: FORMATTED_MAX_SIZE },
  }),
  uploadError: i18n.translate('xpack.agentBuilder.uploadImage.uploadError', {
    defaultMessage: 'Could not upload the image.',
  }),
  tooMany: i18n.translate('xpack.agentBuilder.uploadImage.tooMany', {
    defaultMessage: 'You can attach up to {max} images per message.',
    values: { max: MAX_IMAGES_PER_ROUND },
  }),
  modelUnsupported: i18n.translate('xpack.agentBuilder.uploadImage.modelUnsupported', {
    defaultMessage: "The selected model doesn't support images.",
  }),
};

/** Returns a name that is not already in `existingNames`. Appends ` 2`, ` 3`, ... as needed. */
export const getUniqueName = (originalName: string, existingNames: Set<string>): string => {
  if (!existingNames.has(originalName)) return originalName;
  const dot = originalName.lastIndexOf('.');
  const base = dot !== -1 ? originalName.slice(0, dot) : originalName;
  const ext = dot !== -1 ? originalName.slice(dot) : '';
  let n = 2;
  while (existingNames.has(`${base} ${n}${ext}`)) n++;
  return `${base} ${n}${ext}`;
};

/**
 * Blocks adding another image once `currentImageCount` has reached the per-round limit.
 * Shows a toast and reports telemetry. Returns whether the image was rejected.
 */
export const rejectIfTooManyImages = ({
  file,
  currentImageCount,
  addErrorToast,
  reportEvent,
}: {
  file: File;
  currentImageCount: number;
  addErrorToast: (input: ToastInput) => void;
  reportEvent: ReportEvent;
}): boolean => {
  if (currentImageCount < MAX_IMAGES_PER_ROUND) return false;
  addErrorToast({ title: labels.tooMany });
  reportFileRejected(reportEvent, { file, reason: 'too_many' });
  return true;
};

/** Loads and decodes an image so the browser has it cached. A failure is not an error. */
const preloadImage = async (url: string): Promise<void> => {
  try {
    const image = new Image();
    image.src = url;
    await image.decode();
  } catch {
    // The attachment is added anyway; its tile loads the image itself.
  }
};

/** Shows a toast and returns true when the selected model cannot read images. */
export const rejectIfModelCannotReadImages = ({
  file,
  modelSupportsImages,
  addErrorToast,
  reportEvent,
}: {
  file: File;
  modelSupportsImages: boolean;
  addErrorToast: (input: ToastInput) => void;
  reportEvent: ReportEvent;
}): boolean => {
  if (modelSupportsImages) return false;
  addErrorToast({ title: labels.modelUnsupported });
  reportFileRejected(reportEvent, { file, reason: 'model_unsupported' });
  return true;
};

/** Shows a toast and returns true when the image type is not supported or the image is too large. */
export const rejectInvalidImage = ({
  file,
  addErrorToast,
  reportEvent,
}: {
  file: File;
  addErrorToast: (input: ToastInput) => void;
  reportEvent: ReportEvent;
}): boolean => {
  if (!(SUPPORTED_IMAGE_MIME_TYPES as readonly string[]).includes(file.type)) {
    addErrorToast({ title: labels.invalidType });
    reportFileRejected(reportEvent, { file, reason: 'invalid_type' });
    return true;
  }

  if (file.size > MAX_IMAGE_BYTES) {
    addErrorToast({ title: labels.tooLarge });
    reportFileRejected(reportEvent, { file, reason: 'too_large' });
    return true;
  }

  return false;
};

/**
 * Checks that the file decodes as an image, uploads it to the Files service, and calls
 * upsertAttachments. Reports how the upload ended. Returns whether the attachment was created - `false` tells the caller to
 * remove the inline editor placeholder. Check the file with `rejectInvalidImage` first.
 */
export const processImageFile = async ({
  file,
  name,
  filesClient,
  upsertAttachments,
  addErrorToast,
  reportEvent,
  abortSignal,
  getImageUrl,
}: {
  file: File;
  name: string;
  filesClient: ScopedFilesClient;
  upsertAttachments: (attachments: ConversationAttachment[]) => void;
  addErrorToast: (input: ToastInput) => void;
  reportEvent: ReportEvent;
  abortSignal?: AbortSignal;
  /** The URL the added image is shown from. It is loaded before the attachment is added. */
  getImageUrl?: (fileId: string) => string | undefined;
}): Promise<boolean> => {
  const reportFinished = (failureReason?: FileUploadFailureReason) =>
    reportFileUploadFinished(reportEvent, {
      file,
      mimeType: file.type,
      aborted: Boolean(abortSignal?.aborted),
      failureReason,
    });

  const isRealImage = await createImageBitmap(file).then(
    (bitmap) => {
      bitmap.close();
      return true;
    },
    () => false
  );
  if (!isRealImage) {
    reportFinished('invalid_content');
    if (abortSignal?.aborted) return true;
    addErrorToast({ title: labels.invalidType });
    return false;
  }

  try {
    const { file: fileEntry } = await filesClient.create({ name, mimeType: file.type });
    await filesClient.upload({
      id: fileEntry.id,
      body: file,
      contentType: file.type,
      abortSignal,
      selfDestructOnAbort: true,
    });
    reportFinished();
    if (abortSignal?.aborted) return true;

    // The tile shows the local preview until then, so it does not go blank while the image loads.
    const imageUrl = getImageUrl?.(fileEntry.id);
    if (imageUrl) {
      await preloadImage(imageUrl);
      if (abortSignal?.aborted) return true;
    }
    upsertAttachments([
      {
        type: AttachmentType.image,
        data: { file_id: fileEntry.id, name, mime_type: file.type },
      } as ConversationAttachment,
    ]);
    return true;
  } catch (err: unknown) {
    reportFinished('upload_error');
    if (abortSignal?.aborted) return true;
    addErrorToast({ title: labels.uploadError });
    return false;
  }
};
