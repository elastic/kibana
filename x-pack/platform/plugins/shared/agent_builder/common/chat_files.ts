/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { ELASTIC_INTERNAL_ORIGIN_QUERY_PARAM } from '@kbn/core-http-common';
import { internalApiPath } from './constants';

const chatFilesPath = `${internalApiPath}/chat_files`;

/** Route that serves the content of one chat file. */
export const chatFileRoutePath = `${chatFilesPath}/{file_id}`;

/** Path to load a chat file from. Pass the conversation the file is shown in, if there is one. */
export const getChatFilePath = ({
  fileId,
  conversationId,
}: {
  fileId: string;
  conversationId?: string;
}): string => {
  // An <img src> can't send the internal-origin header, so the path carries it as a query param.
  const query = new URLSearchParams({ [ELASTIC_INTERNAL_ORIGIN_QUERY_PARAM]: 'true' });
  if (conversationId !== undefined) {
    query.set('conversation_id', conversationId);
  }
  return `${chatFilesPath}/${encodeURIComponent(fileId)}?${query.toString()}`;
};
