/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { useCallback, useEffect, useRef, useState } from 'react';
import { v4 as uuidv4 } from 'uuid';
import type { ToastInput } from '@kbn/core/public';
import { AttachmentType } from '@kbn/agent-builder-common/attachments';
import type { ConversationAttachment } from '@kbn/agent-builder-common/attachments';
import { uploadTextFile } from './upload_text_file';
import { useAgentBuilderServices } from '../../../hooks/use_agent_builder_service';
import { useConversationContext } from '../../../context/conversation/conversation_context';

export interface UseTextFileUploadParams {
  addErrorToast: (input: ToastInput) => void;
}

export interface UseTextFileUploadResult {
  /** Names of the files currently uploading, shown as progress pills. */
  uploadingFileNames: Set<string>;
  /** Starts uploading a text file and stages it as a `text_file` attachment once uploaded. */
  handleTextFile: (file: File) => void;
  /** Aborts an in-flight upload and un-stages the attachment. */
  handleRemoveAttachment: (attachment: ConversationAttachment) => void;
}

/**
 * Stages text-file attachments for the composer. Unlike images, files carry a client-minted
 * attachment id and have no inline editor chip: the pill row is their only representation.
 */
export const useTextFileUpload = ({
  addErrorToast,
}: UseTextFileUploadParams): UseTextFileUploadResult => {
  const { textFilesClient } = useAgentBuilderServices();
  const { attachments, conversationId, upsertAttachments, removeAttachment } =
    useConversationContext();
  const [uploadingFileNames, setUploadingFileNames] = useState<Set<string>>(new Set());
  // Per in-flight upload, keyed by the client-minted attachment id.
  const uploadControllers = useRef<Map<string, AbortController>>(new Map());
  const uploadingNamesById = useRef<Map<string, string>>(new Map());

  const attachmentsRef = useRef(attachments);
  attachmentsRef.current = attachments;

  const stopTrackingUpload = useCallback((id: string) => {
    uploadControllers.current.delete(id);
    uploadingNamesById.current.delete(id);
    setUploadingFileNames(new Set(uploadingNamesById.current.values()));
  }, []);

  // Abort every in-flight upload when navigating away from this conversation
  useEffect(() => {
    const controllers = uploadControllers.current;
    const uploadingNames = uploadingNamesById.current;
    return () => {
      for (const controller of controllers.values()) {
        controller.abort();
      }
      controllers.clear();
      uploadingNames.clear();
      setUploadingFileNames(new Set());
    };
  }, [conversationId]);

  const handleTextFile = useCallback(
    (file: File) => {
      if (!upsertAttachments) return;
      const id = uuidv4();
      const controller = new AbortController();
      uploadControllers.current.set(id, controller);
      uploadingNamesById.current.set(id, file.name);
      setUploadingFileNames(new Set(uploadingNamesById.current.values()));

      uploadTextFile({
        file,
        filesClient: textFilesClient,
        addErrorToast,
        abortSignal: controller.signal,
      })
        .then((data) => {
          if (!data || controller.signal.aborted) return;
          upsertAttachments([
            {
              id,
              type: AttachmentType.textFile,
              description: file.name,
              data,
            },
          ]);
        })
        .finally(() => {
          if (uploadControllers.current.get(id) !== controller) return;
          stopTrackingUpload(id);
        });
    },
    [upsertAttachments, textFilesClient, addErrorToast, stopTrackingUpload]
  );

  const handleRemoveAttachment = useCallback(
    (attachment: ConversationAttachment) => {
      if (!removeAttachment) return;
      const current = attachmentsRef.current ?? [];
      const index = current.indexOf(attachment);
      if (!('items' in attachment) && attachment.type === AttachmentType.textFile) {
        const id = attachment.id;
        if (id && uploadControllers.current.has(id)) {
          uploadControllers.current.get(id)?.abort();
          stopTrackingUpload(id);
        }
      }
      if (index !== -1) removeAttachment(index);
    },
    [removeAttachment, stopTrackingUpload]
  );

  return {
    uploadingFileNames,
    handleTextFile,
    handleRemoveAttachment,
  };
};
