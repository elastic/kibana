/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

const DEFAULT_FILE_NAME = 'attachment.txt';
const DEFAULT_MIME_TYPE = 'text/plain';

const MIME_TYPES_BY_EXTENSION: Readonly<Record<string, string>> = {
  md: 'text/markdown',
  csv: 'text/csv',
  html: 'text/html',
  htm: 'text/html',
  json: 'application/json',
};

/** Keeps the last path segment and drops control characters and leading dots (so no "..", no hidden files). */
const sanitizeFileName = (name: string): string =>
  (name.split(/[\\/]/).pop() ?? '')
    .replace(/\p{Cc}/gu, '')
    .trim()
    .replace(/^\.+/, '');

/** The file name and MIME type to save the content of a text attachment with. */
export const getTextDownload = (name = ''): { fileName: string; mimeType: string } => {
  const fileName = sanitizeFileName(name) || DEFAULT_FILE_NAME;
  const extension = fileName.split('.').slice(1).pop()?.toLowerCase();
  return {
    fileName,
    mimeType: (extension && MIME_TYPES_BY_EXTENSION[extension]) || DEFAULT_MIME_TYPE,
  };
};
