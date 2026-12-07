/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

export interface AttachImagesOpts {
  files: readonly File[];
  /** Starts the upload of an image and returns the label of its placeholder, or undefined when refused */
  onPasteFile: (file: File) => string | undefined;
  onUnsupportedFile?: (file: File) => void;
  insertPlaceholder: (label: string) => void;
}

/**
 * Attaches images dropped or picked by the user. It stops at the first file that is refused or is
 * not an image, which has already told the user why, so a batch does not repeat it.
 */
export const attachImages = ({
  files,
  onPasteFile,
  onUnsupportedFile,
  insertPlaceholder,
}: AttachImagesOpts): void => {
  for (const file of files) {
    if (!file.type.startsWith('image/')) {
      onUnsupportedFile?.(file);
      break;
    }
    const label = onPasteFile(file);
    if (!label) break;
    insertPlaceholder(label);
  }
};
