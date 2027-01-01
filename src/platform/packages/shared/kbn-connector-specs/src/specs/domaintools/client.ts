/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import type { AxiosError, AxiosResponse } from 'axios';

interface DomainToolsErrorBody {
  error?: { message?: unknown; messages?: unknown };
}

/** DomainTools' error text: error.message, or the field messages of a 422 (error.messages). */
const vendorDetail = (data: unknown): string => {
  const error = (data as DomainToolsErrorBody | null | undefined)?.error;
  if (typeof error?.message === 'string' && error.message.trim() !== '') {
    return `: ${error.message.trim()}`;
  }
  if (error?.messages && typeof error.messages === 'object') {
    const detail = Object.entries(error.messages)
      .map(([field, texts]) => `${field}: ${[texts].flat().join(' ')}`)
      .join('; ');
    return detail ? `: ${detail}` : '';
  }
  return '';
};

/** Sends one request and rethrows a failure with the action, the HTTP status and DomainTools' message. */
export const domaintoolsRequest = async <T>(
  action: string,
  send: () => Promise<AxiosResponse<T>>
): Promise<AxiosResponse<T>> => {
  try {
    return await send();
  } catch (error) {
    const { response } = error as AxiosError;
    if (response && error instanceof Error) {
      error.message = `${action} failed (HTTP ${response.status})${vendorDetail(response.data)}`;
    }
    throw error;
  }
};
