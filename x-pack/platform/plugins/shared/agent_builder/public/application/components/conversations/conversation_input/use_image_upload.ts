/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { ToastInput } from '@kbn/core/public';
import { AttachmentType } from '@kbn/agent-builder-common/attachments';
import type { ConversationAttachment } from '@kbn/agent-builder-common/attachments';
import type { MessageEditorController } from './message_editor/use_message_editor';
import {
  processImageFile,
  getUniqueName,
  rejectIfModelCannotReadImages,
  rejectIfTooManyImages,
  rejectInvalidImage,
} from './upload_image';
import { reportFileAdded } from './file_events';
import { useAgentBuilderServices } from '../../../hooks/use_agent_builder_service';
import { useKibana } from '../../../hooks/use_kibana';
import { removeMatchingAttachments } from '../../../context/conversation/remove_matching_attachments';
import { useConversationContext } from '../../../context/conversation/conversation_context';

export interface UseImageUploadParams {
  addErrorToast: (input: ToastInput) => void;
  messageEditorController: MessageEditorController;
  modelSupportsImages: boolean;
  /** Attachments of the message being answered. They do not count for the names or the limit. */
  inFlightAttachments: readonly ConversationAttachment[];
}

export interface UseImageUploadResult {
  uploadingNames: Set<string>;
  /** A local preview of each image that is uploading, by name. */
  uploadingPreviews: ReadonlyMap<string, string>;
  handlePasteFile?: (file: File) => string | undefined;
  handleAfterInput: () => void;
  handleRemoveUploadingImage: (name: string) => void;
  handleRemoveAttachment?: (attachment: ConversationAttachment) => void;
  /** Removes every image, uploading ones included. Returns false when there was none. */
  removeAllImages: () => boolean;
}

export const useImageUpload = ({
  addErrorToast,
  messageEditorController,
  modelSupportsImages,
  inFlightAttachments,
}: UseImageUploadParams): UseImageUploadResult => {
  const { filesClient, attachmentsService } = useAgentBuilderServices();
  const { services } = useKibana();
  const { attachments, conversationId, upsertAttachments, removeAttachment, removeAttachments } =
    useConversationContext();
  const [uploadingPreviews, setUploadingPreviews] = useState<ReadonlyMap<string, string>>(
    new Map()
  );
  const uploadingNames = useMemo(() => new Set(uploadingPreviews.keys()), [uploadingPreviews]);
  const uploadControllers = useRef<Map<string, AbortController>>(new Map());
  const previewUrls = useRef<Map<string, string>>(new Map());

  const forgetUpload = useCallback((name: string) => {
    const url = previewUrls.current.get(name);
    if (url) URL.revokeObjectURL(url);
    previewUrls.current.delete(name);
    uploadControllers.current.delete(name);
    setUploadingPreviews((prev) => {
      if (!prev.has(name)) return prev;
      const next = new Map(prev);
      next.delete(name);
      return next;
    });
  }, []);

  const attachmentsRef = useRef(attachments);
  attachmentsRef.current = attachments;
  const inFlightAttachmentsRef = useRef(inFlightAttachments);
  inFlightAttachmentsRef.current = inFlightAttachments;

  // Abort every in-flight upload when navigating away from this conversation
  useEffect(() => {
    const controllers = uploadControllers.current;
    const urls = previewUrls.current;
    return () => {
      for (const controller of controllers.values()) {
        controller.abort();
      }
      for (const url of urls.values()) {
        URL.revokeObjectURL(url);
      }
      controllers.clear();
      urls.clear();
      setUploadingPreviews(new Map());
    };
  }, [conversationId]);

  const handlePasteFile = useCallback(
    (file: File): string | undefined => {
      if (!upsertAttachments) return undefined;
      const { reportEvent } = services.analytics;
      // Refused before the chip is added, so a batch of dropped files stops here.
      if (
        rejectInvalidImage({ file, addErrorToast, reportEvent }) ||
        rejectIfModelCannotReadImages({ file, modelSupportsImages, addErrorToast, reportEvent })
      ) {
        return undefined;
      }
      const current = removeMatchingAttachments(
        attachmentsRef.current ?? [],
        inFlightAttachmentsRef.current
      );
      const existingImageNames = new Set(
        current.flatMap((a) =>
          !('items' in a) && a.type === AttachmentType.image
            ? [(a.data as { name?: string }).name ?? '']
            : []
        )
      );
      // Also include in-flight names so several files added at once don't collide. The controllers
      // are registered synchronously, unlike the state of uploadingNames.
      for (const n of uploadControllers.current.keys()) existingImageNames.add(n);

      if (
        rejectIfTooManyImages({
          file,
          currentImageCount: existingImageNames.size,
          addErrorToast,
          reportEvent: services.analytics.reportEvent,
        })
      ) {
        return undefined;
      }

      const name = getUniqueName(file.name || 'image.png', existingImageNames);
      const controller = new AbortController();
      uploadControllers.current.set(name, controller);
      const previewUrl = URL.createObjectURL(file);
      previewUrls.current.set(name, previewUrl);
      setUploadingPreviews((prev) => new Map(prev).set(name, previewUrl));
      reportFileAdded(services.analytics.reportEvent, file);
      processImageFile({
        file,
        name,
        filesClient,
        upsertAttachments,
        addErrorToast,
        reportEvent: services.analytics.reportEvent,
        abortSignal: controller.signal,
        getImageUrl: (fileId) =>
          attachmentsService
            .getAttachmentUiDefinition(AttachmentType.image)
            ?.getThumbnail?.(
              { id: fileId, type: AttachmentType.image, data: { file_id: fileId } },
              { conversationId }
            ),
      })
        .then((success) => {
          // A name can be reused after this upload was aborted and removed.
          if (!success && uploadControllers.current.get(name) === controller) {
            messageEditorController.removePlaceholderByName(name, 'image');
          }
        })
        .finally(() => {
          if (uploadControllers.current.get(name) !== controller) return;
          forgetUpload(name);
        });
      return name;
    },
    [
      upsertAttachments,
      filesClient,
      addErrorToast,
      services.analytics,
      messageEditorController,
      attachmentsService,
      modelSupportsImages,
      forgetUpload,
      conversationId,
    ]
  );

  const abortUpload = useCallback(
    (name: string) => {
      uploadControllers.current.get(name)?.abort();
      forgetUpload(name);
    },
    [forgetUpload]
  );

  const handleRemoveUploadingImage = useCallback(
    (name: string) => {
      messageEditorController.removePlaceholderByName(name, 'image');
      abortUpload(name);
    },
    [messageEditorController, abortUpload]
  );

  const handleAfterInput = useCallback(() => {
    const placeholderNames = new Set(messageEditorController.getPlaceholderNames('image'));

    const current = attachmentsRef.current;
    if (current && removeAttachment) {
      for (let i = current.length - 1; i >= 0; i--) {
        const a = current[i];
        if ('items' in a || a.type !== AttachmentType.image) continue;
        const name = (a.data as { name?: string }).name;
        if (name && !placeholderNames.has(name)) {
          abortUpload(name);
          removeAttachment(i);
        }
      }
    }

    // To remove a pill if a placeholder was removed before upload completes.
    for (const name of uploadingNames) {
      if (!placeholderNames.has(name)) {
        abortUpload(name);
      }
    }
  }, [removeAttachment, messageEditorController, uploadingNames, abortUpload]);

  const handleRemoveAttachment = useCallback(
    (attachment: ConversationAttachment) => {
      if (!removeAttachment) return;
      const current = attachmentsRef.current ?? [];
      const index = current.indexOf(attachment);
      if (!('items' in attachment) && attachment.type === AttachmentType.image) {
        const name = (attachment.data as { name?: string }).name;
        if (name) {
          messageEditorController.removePlaceholderByName(name, 'image');
          abortUpload(name);
        }
      }
      if (index !== -1) removeAttachment(index);
    },
    [removeAttachment, messageEditorController, abortUpload]
  );

  const removeAllImages = useCallback((): boolean => {
    const images = (attachmentsRef.current ?? []).flatMap((a) =>
      !('items' in a) && a.type === AttachmentType.image ? [a] : []
    );
    const uploads = uploadControllers.current;
    if (images.length === 0 && uploads.size === 0) return false;

    for (const name of [...uploads.keys()]) {
      messageEditorController.removePlaceholderByName(name, 'image');
      abortUpload(name);
    }
    for (const image of images) {
      const name = (image.data as { name?: string }).name;
      if (name) messageEditorController.removePlaceholderByName(name, 'image');
    }
    removeAttachments?.(images);
    return true;
  }, [removeAttachments, messageEditorController, abortUpload]);

  return {
    uploadingNames,
    uploadingPreviews,
    handlePasteFile,
    handleAfterInput,
    handleRemoveUploadingImage,
    handleRemoveAttachment,
    removeAllImages,
  };
};
