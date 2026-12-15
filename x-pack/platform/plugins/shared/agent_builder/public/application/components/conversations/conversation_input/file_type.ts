/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import {
  AttachmentType,
  type BinaryAttachmentData,
  isSupportedBinaryMimeType,
  MAX_BINARY_TEXT_LENGTH,
  SUPPORTED_IMAGE_MIME_TYPES,
  type SupportedBinaryMimeType,
  type TextAttachmentData,
} from '@kbn/agent-builder-common/attachments';

export const TEXT_FILE_MIME_TYPES = ['text/markdown', 'text/plain', 'text/csv'] as const;
export type TextFileMimeType = (typeof TEXT_FILE_MIME_TYPES)[number];
export type FileMimeType = SupportedBinaryMimeType | TextFileMimeType;

// Rejects big files before reading them. A character takes up to 4 bytes, so a file under the
// text length limit always fits.
export const MAX_TEXT_FILE_BYTES = 256 * 1024;
// Text files and PDFs share the attachment_read budget.
export const MAX_TEXT_FILE_LENGTH = MAX_BINARY_TEXT_LENGTH;

const MIME_TYPE_BY_EXTENSION: ReadonlyMap<string, FileMimeType> = new Map([
  ['pdf', 'application/pdf'],
  ['md', 'text/markdown'],
  ['markdown', 'text/markdown'],
  ['txt', 'text/plain'],
  ['csv', 'text/csv'],
]);

const DEFAULT_NAME_BY_MIME_TYPE: Readonly<Record<FileMimeType, string>> = {
  'application/pdf': 'file.pdf',
  'text/markdown': 'file.md',
  'text/plain': 'file.txt',
  'text/csv': 'file.csv',
};

const TYPE_LABEL_BY_MIME_TYPE: Readonly<Record<FileMimeType, string>> = {
  'application/pdf': 'PDF',
  'text/markdown': 'MD',
  'text/plain': 'TXT',
  'text/csv': 'CSV',
};

export const isTextFileMimeType = (value: unknown): value is TextFileMimeType =>
  TEXT_FILE_MIME_TYPES.some((mimeType) => mimeType === value);

const isFileMimeType = (value: string | undefined): value is FileMimeType =>
  isSupportedBinaryMimeType(value) || isTextFileMimeType(value);

/** The lower-case extension of a file name, undefined when it has none. */
export const getExtension = (name: string): string | undefined => {
  const dotIndex = name.lastIndexOf('.');
  if (dotIndex === -1) return undefined;
  return name.slice(dotIndex + 1).toLowerCase();
};

export const getFileMimeType = ({
  name,
  type,
}: Pick<File, 'name' | 'type'>): FileMimeType | undefined => {
  const extension = getExtension(name);
  if (extension === undefined) return isFileMimeType(type) ? type : undefined;
  return MIME_TYPE_BY_EXTENSION.get(extension);
};

/**
 * The `accept` value of the file picker: images and the file types the server can read. Extensions
 * are listed too, because the system may give a file such as `.md` no type.
 */
export const getFilePickerAccept = (acceptedFileMimeTypes: readonly FileMimeType[]): string => {
  const extensions = Array.from(MIME_TYPE_BY_EXTENSION)
    .filter(([, mimeType]) => acceptedFileMimeTypes.includes(mimeType))
    .map(([extension]) => `.${extension}`);
  return [...SUPPORTED_IMAGE_MIME_TYPES, ...acceptedFileMimeTypes, ...extensions].join(',');
};

export const getFileAttachmentKind = (mimeType: FileMimeType): 'binary' | 'text' =>
  isSupportedBinaryMimeType(mimeType) ? 'binary' : 'text';

export const getFileName = (file: File, mimeType: FileMimeType): string =>
  file.name || DEFAULT_NAME_BY_MIME_TYPE[mimeType];

/** The mime type stored with the file, or the one taken from its name while it has none. */
export const resolveFileMimeType = ({
  name,
  mimeType,
}: {
  name: string;
  mimeType?: string;
}): FileMimeType | undefined =>
  isFileMimeType(mimeType) ? mimeType : getFileMimeType({ name, type: '' });

/** A short label for the file type, for example `PDF`. */
export const getFileTypeLabel = (mimeType: FileMimeType): string =>
  TYPE_LABEL_BY_MIME_TYPE[mimeType];

/** The file name of a `text` attachment that comes from a file, otherwise undefined. */
export const getTextFileName = (attachment: {
  type: string;
  data?: unknown;
}): string | undefined =>
  attachment.type === AttachmentType.text
    ? (attachment.data as Partial<TextAttachmentData> | undefined)?.name
    : undefined;

export interface FileAttachmentInfo {
  name: string;
  mimeType?: string;
}

/** The name and MIME type of a PDF or a text file attachment, otherwise undefined. */
export const getFileAttachmentInfo = (attachment: {
  type: string;
  data?: unknown;
  description?: string;
}): FileAttachmentInfo | undefined => {
  const { type, data, description } = attachment;
  const name =
    type === AttachmentType.binary
      ? ((data as Partial<BinaryAttachmentData> | undefined)?.name ?? description)
      : getTextFileName(attachment);
  if (!name) return undefined;
  return { name, mimeType: (data as { mime_type?: string } | undefined)?.mime_type };
};
