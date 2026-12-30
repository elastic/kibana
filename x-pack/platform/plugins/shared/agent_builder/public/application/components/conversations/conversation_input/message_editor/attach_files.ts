/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { PlaceholderKind } from './attachment_placeholder';
import { getFileAttachmentKind, getFileMimeType, type FileMimeType } from '../file_type';

export interface AttachFilesOpts {
  files: readonly File[];
  /** The file types the server can read, besides images */
  acceptedFileMimeTypes: readonly FileMimeType[];
  /** Starts the upload of a file and returns the label of its placeholder, or undefined when refused */
  onPasteFile: (file: File) => string | undefined;
  onUnsupportedFile?: (file: File) => void;
  insertPlaceholder: (label: string, kind: PlaceholderKind) => void;
}

const getFileKind = (
  file: File,
  acceptedFileMimeTypes: readonly FileMimeType[]
): PlaceholderKind | undefined => {
  if (file.type.startsWith('image/')) return 'image';
  const mimeType = getFileMimeType(file);
  if (mimeType && acceptedFileMimeTypes.includes(mimeType)) return getFileAttachmentKind(mimeType);
  return undefined;
};

/**
 * Attaches files that the user pasted, dropped or picked. It stops at the first file that is refused
 * or not supported, which has already told the user why, so a batch does not repeat it.
 */
export const attachFiles = ({
  files,
  acceptedFileMimeTypes,
  onPasteFile,
  onUnsupportedFile,
  insertPlaceholder,
}: AttachFilesOpts): void => {
  for (const file of files) {
    const kind = getFileKind(file, acceptedFileMimeTypes);
    if (!kind) {
      onUnsupportedFile?.(file);
      break;
    }
    const label = onPasteFile(file);
    if (!label) break;
    insertPlaceholder(label, kind);
  }
};
