/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { useCallback, useEffect, useRef } from 'react';
import useSet from 'react-use/lib/useSet';
import type { ToastInput } from '@kbn/core/public';
import { AttachmentType } from '@kbn/agent-builder-common/attachments';
import type {
  ConversationAttachment,
  SupportedBinaryMimeType,
} from '@kbn/agent-builder-common/attachments';
import type { MessageEditorController } from './message_editor/use_message_editor';
import { uploadBinary } from './upload_binary';
import { reportFileAdded, reportFileUploadFinished } from './file_events';
import { useKibana } from '../../../hooks/use_kibana';
import { useAgentBuilderServices } from '../../../hooks/use_agent_builder_service';
import { useAgentId } from '../../../hooks/use_conversation';
import { useConversationContext } from '../../../context/conversation/conversation_context';

export interface UseBinaryUploadParams {
  addErrorToast: (input: ToastInput) => void;
  messageEditorController: MessageEditorController;
}

export interface UseBinaryUploadResult {
  loadingBinaryNames: Set<string>;
  /** Names of the uploads in flight, up to date before the state shows them. */
  getUploadingNames: () => string[];
  handlePasteBinary?: (file: File, name: string, mimeType: SupportedBinaryMimeType) => void;
  handleAfterInput: () => void;
  handleRemoveBinary: (name: string) => void;
  /** Makes this hook the owner of PDFs that came back into the composer with their chips, so the chips drive them again. */
  adopt: (attachments: readonly ConversationAttachment[]) => void;
}

/** Uploads a pasted PDF to Files. The message carries only the file id; the server reads the file on Send. */
export const useBinaryUpload = ({
  addErrorToast,
  messageEditorController,
}: UseBinaryUploadParams): UseBinaryUploadResult => {
  const { binaryFilesClient } = useAgentBuilderServices();
  const { services } = useKibana();
  const agentId = useAgentId();
  const { attachments, conversationId, upsertAttachments, removeAttachments } =
    useConversationContext();
  const [
    loadingBinaryNames,
    { add: addLoadingName, remove: removeLoadingName, clear: clearLoadingNames },
  ] = useSet<string>();
  // Uploads in flight, by file name.
  const controllers = useRef<Map<string, AbortController>>(new Map());
  // File id of each PDF this hook added, by name, so binary attachments from other features stay.
  const addedFileIds = useRef<Map<string, string>>(new Map());

  const attachmentsRef = useRef(attachments);
  attachmentsRef.current = attachments;

  // Leaving the conversation or the agent stops the uploads. Uploaded files stay in Files.
  useEffect(() => {
    const inFlight = controllers.current;
    const added = addedFileIds.current;
    return () => {
      for (const controller of inFlight.values()) {
        controller.abort();
      }
      inFlight.clear();
      added.clear();
      clearLoadingNames();
    };
  }, [conversationId, agentId, clearLoadingNames]);

  const stopUpload = useCallback(
    (name: string) => {
      controllers.current.get(name)?.abort();
      controllers.current.delete(name);
      removeLoadingName(name);
    },
    [removeLoadingName]
  );

  const removeAttachmentsByName = useCallback(
    (names: readonly string[]) => {
      const fileIds = new Set(names.flatMap((name) => addedFileIds.current.get(name) ?? []));
      for (const name of names) addedFileIds.current.delete(name);
      if (fileIds.size === 0) return;
      const toRemove = (attachmentsRef.current ?? []).filter(
        (attachment) =>
          !('items' in attachment) &&
          attachment.type === AttachmentType.binary &&
          attachment.origin !== undefined &&
          fileIds.has(attachment.origin)
      );
      if (toRemove.length > 0) removeAttachments?.(toRemove);
    },
    [removeAttachments]
  );

  const handlePasteBinary = useCallback(
    (file: File, name: string, mimeType: SupportedBinaryMimeType) => {
      if (!upsertAttachments) return;
      const controller = new AbortController();
      controllers.current.set(name, controller);
      addLoadingName(name);
      const { reportEvent } = services.analytics;
      reportFileAdded(reportEvent, file, mimeType);

      uploadBinary({ file, name, mimeType, binaryFilesClient, signal: controller.signal }).then(
        (result) => {
          reportFileUploadFinished(reportEvent, {
            file,
            mimeType,
            aborted: controller.signal.aborted,
            failureReason: result.status === 'failed' ? 'upload_error' : undefined,
          });
          // The chip was deleted meanwhile, and its name may belong to a new upload by now.
          if (controllers.current.get(name) !== controller) return;
          if (result.status === 'aborted') return;
          controllers.current.delete(name);
          removeLoadingName(name);

          if (result.status === 'failed') {
            addErrorToast({ title: result.message, text: name });
            messageEditorController.removePlaceholderByName(name, 'binary');
            return;
          }
          addedFileIds.current.set(name, result.fileId);
          upsertAttachments([
            { type: AttachmentType.binary, origin: result.fileId, description: name },
          ]);
        }
      );
    },
    [
      upsertAttachments,
      addLoadingName,
      services.analytics,
      binaryFilesClient,
      removeLoadingName,
      addErrorToast,
      messageEditorController,
    ]
  );

  // Keeps the work in step with the chips: a chip the user deleted drops its upload or its attachment.
  const handleAfterInput = useCallback(() => {
    const chipNames = new Set(messageEditorController.getPlaceholderNames('binary'));
    for (const name of [...controllers.current.keys()]) {
      if (!chipNames.has(name)) stopUpload(name);
    }
    removeAttachmentsByName(
      [...addedFileIds.current.keys()].filter((name) => !chipNames.has(name))
    );
  }, [messageEditorController, stopUpload, removeAttachmentsByName]);

  const handleRemoveBinary = useCallback(
    (name: string) => {
      messageEditorController.removePlaceholderByName(name, 'binary');
      stopUpload(name);
      removeAttachmentsByName([name]);
    },
    [messageEditorController, stopUpload, removeAttachmentsByName]
  );

  const adopt = useCallback(
    (toAdopt: readonly ConversationAttachment[]) => {
      const chipNames = new Set(messageEditorController.getPlaceholderNames('binary'));
      for (const attachment of toAdopt) {
        if ('items' in attachment || attachment.type !== AttachmentType.binary) continue;
        const { origin, description } = attachment;
        if (origin && description && chipNames.has(description)) {
          addedFileIds.current.set(description, origin);
        }
      }
    },
    [messageEditorController]
  );

  const getUploadingNames = useCallback(() => [...controllers.current.keys()], []);

  return {
    loadingBinaryNames,
    getUploadingNames,
    handlePasteBinary: upsertAttachments ? handlePasteBinary : undefined,
    handleAfterInput,
    handleRemoveBinary,
    adopt,
  };
};
