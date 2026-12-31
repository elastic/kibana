/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

const DEFAULT_FILE_NAME = 'attachment.txt';
const DEFAULT_MIME_TYPE = 'text/plain';
const MAX_FILE_NAME_LENGTH = 200;

// Control and format characters (so no right-to-left override) and the characters Windows forbids.
const FORBIDDEN_CHARACTERS = /[:*?"<>|\p{Cc}\p{Cf}]/gu;

// Only these extensions are kept. The name is chosen by the agent, so any other one (`.bat`, `.js`)
// gets `.txt` added: a file the OS would run is never saved.
const MIME_TYPES_BY_EXTENSION: Readonly<Record<string, string>> = {
  md: 'text/markdown',
  markdown: 'text/markdown',
  csv: 'text/csv',
  tsv: 'text/tab-separated-values',
  html: 'text/html',
  htm: 'text/html',
  json: 'application/json',
  yaml: 'application/yaml',
  yml: 'application/yaml',
  xml: 'application/xml',
  sql: DEFAULT_MIME_TYPE,
  log: DEFAULT_MIME_TYPE,
  txt: DEFAULT_MIME_TYPE,
};

const getExtension = (fileName: string): string | undefined =>
  fileName.split('.').slice(1).pop()?.toLowerCase();

/** Keeps the last path segment, drops forbidden characters, and trims dots and spaces from the ends. */
const sanitizeFileName = (name: string): string =>
  (name.split(/[\\/]/).pop() ?? '')
    .replace(FORBIDDEN_CHARACTERS, '')
    .trim()
    .replace(/^[.\s]+|[.\s]+$/g, '');

/** Shortens the name to the limit, keeping its extension. */
const capLength = (fileName: string): string => {
  if (fileName.length <= MAX_FILE_NAME_LENGTH) return fileName;
  const extension = fileName.slice(fileName.lastIndexOf('.'));
  return fileName.slice(0, MAX_FILE_NAME_LENGTH - extension.length) + extension;
};

/** The file name and MIME type to save the content of a text attachment with. */
export const getTextDownload = (name = ''): { fileName: string; mimeType: string } => {
  const cleaned = sanitizeFileName(name);
  if (!cleaned) return { fileName: DEFAULT_FILE_NAME, mimeType: DEFAULT_MIME_TYPE };

  const extension = getExtension(cleaned);
  // `hasOwn`, not `in`: names like `constructor` must not match the object prototype.
  const knownExtension =
    extension !== undefined && Object.hasOwn(MIME_TYPES_BY_EXTENSION, extension);
  return {
    fileName: capLength(knownExtension ? cleaned : `${cleaned}.txt`),
    mimeType: (knownExtension && MIME_TYPES_BY_EXTENSION[extension]) || DEFAULT_MIME_TYPE,
  };
};
