/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { useCallback, useEffect, useRef, useState } from 'react';
import type { ToastInput } from '@kbn/core/public';
import { AttachmentType } from '@kbn/agent-builder-common/attachments';
import type { ConversationAttachment } from '@kbn/agent-builder-common/attachments';
import type { MessageEditorController } from './message_editor/use_message_editor';
import {
  processImageFile,
  getUniqueName,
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
  /** Attachments of the message being answered. They do not count for the names or the limit. */
  inFlightAttachments?: readonly ConversationAttachment[];
}

export interface UseImageUploadResult {
  uploadingNames: Set<string>;
  handlePasteFile?: (file: File) => string | undefined;
  handleAfterInput: () => void;
  handleRemoveUploadingImage: (name: string) => void;
  handleRemoveAttachment?: (attachment: ConversationAttachment) => void;
}

export const useImageUpload = ({
  addErrorToast,
  messageEditorController,
  inFlightAttachments = [],
}: UseImageUploadParams): UseImageUploadResult => {
  const { filesClient } = useAgentBuilderServices();
  const { services } = useKibana();
  const { attachments, conversationId, upsertAttachments, removeAttachment } =
    useConversationContext();
  const [uploadingNames, setUploadingNames] = useState<Set<string>>(new Set());
  const uploadControllers = useRef<Map<string, AbortController>>(new Map());

  const attachmentsRef = useRef(attachments);
  attachmentsRef.current = attachments;
  const inFlightAttachmentsRef = useRef(inFlightAttachments);
  inFlightAttachmentsRef.current = inFlightAttachments;

  // Abort every in-flight upload when navigating away from this conversation
  useEffect(() => {
    const controllers = uploadControllers.current;
    return () => {
      for (const controller of controllers.values()) {
        controller.abort();
      }
      controllers.clear();
      setUploadingNames(new Set());
    };
  }, [conversationId]);

  const handlePasteFile = useCallback(
    (file: File): string | undefined => {
      if (!upsertAttachments) return undefined;
      // Refused before the chip is added, so a batch of dropped files stops here.
      if (
        rejectInvalidImage({ file, addErrorToast, reportEvent: services.analytics.reportEvent })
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

      setUploadingNames((prev) => new Set([...prev, name]));
      reportFileAdded(services.analytics.reportEvent, file);
      processImageFile({
        file,
        name,
        filesClient,
        upsertAttachments,
        addErrorToast,
        reportEvent: services.analytics.reportEvent,
        abortSignal: controller.signal,
      })
        .then((success) => {
          // A name can be reused after this upload was aborted and removed.
          if (!success && uploadControllers.current.get(name) === controller) {
            messageEditorController.removePlaceholderByName(name, 'image');
          }
        })
        .finally(() => {
          if (uploadControllers.current.get(name) !== controller) return;
          uploadControllers.current.delete(name);
          setUploadingNames((prev) => {
            const next = new Set(prev);
            next.delete(name);
            return next;
          });
        });
      return name;
    },
    [upsertAttachments, filesClient, addErrorToast, services.analytics, messageEditorController]
  );

  const abortUpload = useCallback((name: string) => {
    uploadControllers.current.get(name)?.abort();
    uploadControllers.current.delete(name);
    setUploadingNames((prev) => {
      const next = new Set(prev);
      next.delete(name);
      return next;
    });
  }, []);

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
          uploadControllers.current.get(name)?.abort();
          uploadControllers.current.delete(name);
          setUploadingNames((prev) => {
            const next = new Set(prev);
            next.delete(name);
            return next;
          });
        }
      }
      if (index !== -1) removeAttachment(index);
    },
    [removeAttachment, messageEditorController]
  );

  return {
    uploadingNames,
    handlePasteFile,
    handleAfterInput,
    handleRemoveUploadingImage,
    handleRemoveAttachment,
  };
};
