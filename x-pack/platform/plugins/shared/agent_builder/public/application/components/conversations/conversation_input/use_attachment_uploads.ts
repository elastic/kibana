/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { useCallback, useMemo, useRef } from 'react';
import type { ToastInput } from '@kbn/core/public';
import {
  AttachmentType,
  isSupportedBinaryMimeType,
  type ConversationAttachment,
} from '@kbn/agent-builder-common/attachments';
import type { MessageEditorController } from './message_editor/use_message_editor';
import {
  getFileAttachmentInfo,
  getFileMimeType,
  getFileName,
  getTextFileName,
  TEXT_FILE_MIME_TYPES,
  type FileMimeType,
} from './file_type';
import { rejectIfTooManyFiles, rejectInvalidFile, showUnsupportedFileToast } from './file_checks';
import { getUniqueName } from './upload_image';
import { reportFileRejected } from './file_events';
import { useImageUpload } from './use_image_upload';
import { useBinaryUpload } from './use_binary_upload';
import { useTextFileUpload } from './use_text_file_upload';
import { removeMatchingAttachments } from '../../../context/conversation/remove_matching_attachments';
import { useConversationContext } from '../../../context/conversation/conversation_context';
import { useKibana } from '../../../hooks/use_kibana';
import { useSupportedBinaryTypes } from '../../../hooks/use_supported_binary_types';

export interface UseAttachmentUploadsParams {
  addErrorToast: (input: ToastInput) => void;
  messageEditorController: MessageEditorController;
  modelSupportsImages: boolean;
  inFlightAttachments: readonly ConversationAttachment[];
}

export interface LoadingFile {
  name: string;
  kind: 'binary' | 'text';
}

/** Names of the files (PDF and text) that are already in the input attachments. */
const getAddedFileNames = (attachments: readonly ConversationAttachment[] = []): string[] =>
  attachments.flatMap((attachment) => {
    if ('items' in attachment) return [];
    const fileInfo = getFileAttachmentInfo(attachment);
    return fileInfo ? [fileInfo.name] : [];
  });

/** Puts the image, PDF and text file uploads behind one set of handlers for the message editor and the pills. */
export const useAttachmentUploads = ({
  addErrorToast,
  messageEditorController,
  modelSupportsImages,
  inFlightAttachments,
}: UseAttachmentUploadsParams) => {
  const { attachments, removeAttachments } = useConversationContext();
  const { services } = useKibana();

  const {
    uploadingNames,
    uploadingPreviews,
    handlePasteFile: handlePasteImage,
    handleAfterInput: handleAfterImageInput,
    handleRemoveUploadingImage,
    handleRemoveAttachment: handleRemoveImageAttachment,
    removeAllImages,
  } = useImageUpload({
    addErrorToast,
    messageEditorController,
    modelSupportsImages,
    inFlightAttachments,
  });

  const supportedBinaryMimeTypes = useSupportedBinaryTypes();
  const acceptedFileMimeTypes = useMemo<readonly FileMimeType[]>(
    () => [...TEXT_FILE_MIME_TYPES, ...supportedBinaryMimeTypes],
    [supportedBinaryMimeTypes]
  );

  const {
    loadingBinaryNames,
    getUploadingNames: getUploadingBinaryNames,
    handlePasteBinary,
    handleAfterInput: handleAfterBinaryInput,
    handleRemoveBinary,
    adopt: adoptBinary,
  } = useBinaryUpload({ addErrorToast, messageEditorController });

  const {
    loadingTextFileNames,
    getReadingNames: getReadingTextFileNames,
    handlePasteTextFile,
    handleAfterInput: handleAfterTextFileInput,
    handleRemoveTextFile,
    adopt: adoptTextFile,
  } = useTextFileUpload({ addErrorToast, messageEditorController });

  const loadingFiles = useMemo<LoadingFile[]>(
    () => [
      ...[...loadingBinaryNames].map((name) => ({ name, kind: 'binary' as const })),
      ...[...loadingTextFileNames].map((name) => ({ name, kind: 'text' as const })),
    ],
    [loadingBinaryNames, loadingTextFileNames]
  );

  const uploadingChipNames = useMemo(
    () => new Set([...uploadingNames, ...loadingBinaryNames, ...loadingTextFileNames]),
    [uploadingNames, loadingBinaryNames, loadingTextFileNames]
  );

  const attachmentsRef = useRef(attachments);
  attachmentsRef.current = attachments;
  const inFlightAttachmentsRef = useRef(inFlightAttachments);
  inFlightAttachmentsRef.current = inFlightAttachments;

  const handlePasteFile = useCallback(
    (file: File): string | undefined => {
      const mimeType = getFileMimeType(file);
      if (!mimeType) return handlePasteImage?.(file);

      const isBinary = isSupportedBinaryMimeType(mimeType);
      if (isBinary ? !handlePasteBinary : !handlePasteTextFile) return undefined;
      const { reportEvent } = services.analytics;
      if (rejectInvalidFile({ file, addErrorToast, reportEvent })) return undefined;

      // Read from refs and the editor, not from state: React can re-render between the files of
      // one batch, and a finished file is in the state only after the next render.
      const namesInUse = new Set([
        ...getAddedFileNames(
          removeMatchingAttachments(attachmentsRef.current ?? [], inFlightAttachmentsRef.current)
        ),
        ...getUploadingBinaryNames(),
        ...getReadingTextFileNames(),
        ...messageEditorController.getPlaceholderNames('binary'),
        ...messageEditorController.getPlaceholderNames('text'),
      ]);
      const defaultName = getFileName(file, mimeType);
      if (
        rejectIfTooManyFiles({
          file,
          mimeType,
          currentFileCount: namesInUse.size,
          fileName: defaultName,
          addErrorToast,
          reportEvent,
        })
      ) {
        return undefined;
      }

      const name = getUniqueName(defaultName, namesInUse);
      if (isBinary) {
        handlePasteBinary?.(file, name, mimeType);
      } else {
        handlePasteTextFile?.(file, name, mimeType);
      }
      return name;
    },
    [
      addErrorToast,
      services.analytics,
      messageEditorController,
      getUploadingBinaryNames,
      getReadingTextFileNames,
      handlePasteImage,
      handlePasteBinary,
      handlePasteTextFile,
    ]
  );

  const handleAfterInput = useCallback(() => {
    handleAfterImageInput();
    handleAfterBinaryInput();
    handleAfterTextFileInput();
  }, [handleAfterImageInput, handleAfterBinaryInput, handleAfterTextFileInput]);

  const handleRemoveAttachment = useCallback(
    (attachment: ConversationAttachment) => {
      if (!('items' in attachment)) {
        if (attachment.type === AttachmentType.binary) {
          const binaryName = getFileAttachmentInfo(attachment)?.name;
          if (binaryName) handleRemoveBinary(binaryName);
          // The hook removes only the PDFs it added; a host may have added this one.
          removeAttachments?.([attachment]);
          return;
        }
        const textFileName = getTextFileName(attachment);
        if (textFileName) {
          handleRemoveTextFile(textFileName);
          return;
        }
      }
      handleRemoveImageAttachment?.(attachment);
    },
    [handleRemoveBinary, removeAttachments, handleRemoveTextFile, handleRemoveImageAttachment]
  );

  const adoptAttachments = useCallback(
    (toAdopt: readonly ConversationAttachment[]) => {
      adoptBinary(toAdopt);
      adoptTextFile(toAdopt);
    },
    [adoptBinary, adoptTextFile]
  );

  const handleRemoveLoadingFile = useCallback(
    (name: string) => {
      if (loadingBinaryNames.has(name)) {
        handleRemoveBinary(name);
      } else {
        handleRemoveTextFile(name);
      }
    },
    [loadingBinaryNames, handleRemoveBinary, handleRemoveTextFile]
  );

  const handleUnsupportedFile = useCallback(
    (file: File) => {
      showUnsupportedFileToast(addErrorToast, file);
      reportFileRejected(services.analytics.reportEvent, { file, reason: 'invalid_type' });
    },
    [addErrorToast, services.analytics]
  );

  return {
    uploadingPreviews,
    loadingFiles,
    uploadingChipNames,
    isUploading: uploadingNames.size > 0 || loadingFiles.length > 0,
    acceptedFileMimeTypes,
    handlePasteFile,
    handleUnsupportedFile,
    handleAfterInput,
    handleRemoveAttachment,
    handleRemoveLoadingFile,
    handleRemoveUploadingImage,
    adoptAttachments,
    removeAllImages,
  };
};
