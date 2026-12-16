/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { useCallback, useEffect, useRef } from 'react';
import useSet from 'react-use/lib/useSet';
import { useQueryClient } from '@kbn/react-query';
import type { ToastInput } from '@kbn/core/public';
import type { Conversation } from '@kbn/agent-builder-common';
import { AttachmentType } from '@kbn/agent-builder-common/attachments';
import type { ConversationAttachment } from '@kbn/agent-builder-common/attachments';
import type { MessageEditorController } from './message_editor/use_message_editor';
import { getTextFileName, type TextFileMimeType } from './file_type';
import { readTextFile } from './read_text_file';
import { findStoredTextFileId } from './find_stored_text_file';
import { reportFileAdded, reportFileUploadFinished } from './file_events';
import { useKibana } from '../../../hooks/use_kibana';
import { queryKeys } from '../../../query_keys';
import { useConversationContext } from '../../../context/conversation/conversation_context';

export interface UseTextFileUploadParams {
  addErrorToast: (input: ToastInput) => void;
  messageEditorController: MessageEditorController;
}

export interface UseTextFileUploadResult {
  loadingTextFileNames: Set<string>;
  /** Names of the reads in flight, up to date before the state shows them. */
  getReadingNames: () => string[];
  handlePasteTextFile?: (file: File, name: string, mimeType: TextFileMimeType) => void;
  handleAfterInput: () => void;
  handleRemoveTextFile: (name: string) => void;
  /** Makes this hook the owner of text files that came back into the composer with their chips, so the chips drive them again. */
  adopt: (attachments: readonly ConversationAttachment[]) => void;
}

export const useTextFileUpload = ({
  addErrorToast,
  messageEditorController,
}: UseTextFileUploadParams): UseTextFileUploadResult => {
  const { attachments, conversationId, upsertAttachments, removeAttachments } =
    useConversationContext();
  const queryClient = useQueryClient();
  const { services } = useKibana();
  const [
    loadingTextFileNames,
    { add: addLoadingName, remove: removeLoadingName, clear: clearLoadingNames },
  ] = useSet<string>();
  const readControllers = useRef<Map<string, AbortController>>(new Map());
  // Names of the text files this hook added, so text attachments from other features stay.
  const addedNames = useRef<Set<string>>(new Set());

  const attachmentsRef = useRef(attachments);
  attachmentsRef.current = attachments;

  // Drops the results of reads still running when the user leaves this conversation.
  // A read can't be stopped (`file.arrayBuffer()` has no signal), so the controller only marks it as stale.
  useEffect(() => {
    const controllers = readControllers.current;
    return () => {
      for (const controller of controllers.values()) {
        controller.abort();
      }
      controllers.clear();
      clearLoadingNames();
    };
  }, [conversationId, clearLoadingNames]);

  const stopReading = useCallback(
    (name: string) => {
      readControllers.current.get(name)?.abort();
      readControllers.current.delete(name);
      removeLoadingName(name);
    },
    [removeLoadingName]
  );

  const removeAttachmentsByName = useCallback(
    (names: readonly string[]) => {
      if (names.length === 0) return;
      for (const name of names) addedNames.current.delete(name);
      const toRemove = (attachmentsRef.current ?? []).filter((attachment) => {
        if ('items' in attachment) return false;
        const name = getTextFileName(attachment);
        return name !== undefined && names.includes(name);
      });
      if (toRemove.length > 0) removeAttachments?.(toRemove);
    },
    [removeAttachments]
  );

  const handlePasteTextFile = useCallback(
    (file: File, name: string, mimeType: TextFileMimeType) => {
      if (!upsertAttachments) return;
      const controller = new AbortController();
      readControllers.current.set(name, controller);
      addLoadingName(name);
      const { reportEvent } = services.analytics;
      reportFileAdded(reportEvent, file, mimeType);

      readTextFile(file).then((result) => {
        reportFileUploadFinished(reportEvent, {
          file,
          mimeType,
          aborted: controller.signal.aborted,
          failureReason: result.status === 'failed' ? result.reason : undefined,
        });
        // The chip was deleted meanwhile, and its name may belong to a new read by now.
        if (readControllers.current.get(name) !== controller) return;
        readControllers.current.delete(name);
        removeLoadingName(name);

        if (result.status === 'failed') {
          addErrorToast({ title: result.message, text: name });
          messageEditorController.removePlaceholderByName(name, 'text');
          return;
        }
        addedNames.current.add(name);
        const textFile = { content: result.content, name };
        upsertAttachments([{ type: AttachmentType.text, data: textFile }]);

        const conversation = conversationId
          ? queryClient.getQueryData<Conversation>(queryKeys.conversations.byId(conversationId))
          : undefined;
        const storedTextFileId = findStoredTextFileId(textFile, conversation?.attachments);
        if (storedTextFileId) {
          messageEditorController.setPlaceholderAttachmentId(name, 'text', storedTextFileId);
        }
      });
    },
    [
      upsertAttachments,
      addLoadingName,
      services.analytics,
      removeLoadingName,
      addErrorToast,
      messageEditorController,
      conversationId,
      queryClient,
    ]
  );

  // Keeps the attachments in step with the chips: a chip the user deleted drops its text file.
  const handleAfterInput = useCallback(() => {
    const chipNames = new Set(messageEditorController.getPlaceholderNames('text'));
    for (const name of [...readControllers.current.keys()]) {
      if (!chipNames.has(name)) stopReading(name);
    }
    removeAttachmentsByName([...addedNames.current].filter((name) => !chipNames.has(name)));
  }, [messageEditorController, stopReading, removeAttachmentsByName]);

  const handleRemoveTextFile = useCallback(
    (name: string) => {
      messageEditorController.removePlaceholderByName(name, 'text');
      stopReading(name);
      removeAttachmentsByName([name]);
    },
    [messageEditorController, stopReading, removeAttachmentsByName]
  );

  const adopt = useCallback(
    (toAdopt: readonly ConversationAttachment[]) => {
      const chipNames = new Set(messageEditorController.getPlaceholderNames('text'));
      for (const attachment of toAdopt) {
        if ('items' in attachment) continue;
        const name = getTextFileName(attachment);
        if (name !== undefined && chipNames.has(name)) addedNames.current.add(name);
      }
    },
    [messageEditorController]
  );

  const getReadingNames = useCallback(() => [...readControllers.current.keys()], []);

  return {
    loadingTextFileNames,
    getReadingNames,
    handlePasteTextFile: upsertAttachments ? handlePasteTextFile : undefined,
    handleAfterInput,
    handleRemoveTextFile,
    adopt,
  };
};
