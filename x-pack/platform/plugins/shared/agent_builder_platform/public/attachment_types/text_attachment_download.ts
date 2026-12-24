/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

export const DEFAULT_TEXT_ATTACHMENT_FILENAME = 'attachment.txt';

const MAX_FILENAME_LENGTH = 200;
const DEFAULT_EXTENSION = '.txt';
const FORBIDDEN_FILENAME_CHARS = /[:*?"<>|\p{Cc}\p{Cf}]/gu;

// Only these extensions are kept. Any other one (for example `.js` or `.bat`) gets `.txt` added,
// so an LLM-chosen name can never save a file the OS would run.
const MIME_TYPE_BY_EXTENSION: Readonly<Record<string, string>> = {
  '.md': 'text/markdown',
  '.markdown': 'text/markdown',
  '.csv': 'text/csv',
  '.html': 'text/html',
  '.htm': 'text/html',
  '.json': 'application/json',
  '.txt': 'text/plain',
};

const getExtension = (filename: string): string => {
  const dotIndex = filename.lastIndexOf('.');
  return dotIndex > 0 ? filename.slice(dotIndex).toLowerCase() : '';
};

const capLength = (filename: string): string => {
  if (filename.length <= MAX_FILENAME_LENGTH) {
    return filename;
  }
  const dotIndex = filename.lastIndexOf('.');
  const extension = filename.slice(dotIndex);
  return filename.slice(0, MAX_FILENAME_LENGTH - extension.length) + extension;
};

/**
 * Turns a (possibly LLM-provided) file name into a safe download name.
 */
export const sanitizeFilename = (name?: string): string => {
  const lastPart = (name ?? '').split(/[/\\]/).pop() ?? '';
  const cleaned = lastPart
    .replace(FORBIDDEN_FILENAME_CHARS, '')
    .trim()
    .replace(/^[.\s]+/, '')
    .replace(/[.\s]+$/, '');

  if (!cleaned) {
    return DEFAULT_TEXT_ATTACHMENT_FILENAME;
  }

  const withSafeExtension = MIME_TYPE_BY_EXTENSION[getExtension(cleaned)]
    ? cleaned
    : `${cleaned}${DEFAULT_EXTENSION}`;
  return capLength(withSafeExtension);
};

/**
 * Returns the MIME type for a file name, based on its extension.
 */
export const getMimeType = (filename: string): string =>
  MIME_TYPE_BY_EXTENSION[getExtension(filename)] ?? 'text/plain';
