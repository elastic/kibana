/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { isAxiosError } from 'axios';

export const GRAPH_BASE = 'https://graph.microsoft.com/v1.0';

/** `https://graph.microsoft.com/v1.0/users/{mailbox}`, the base of every mailbox route. */
export const userUrl = (mailbox: string): string =>
  `${GRAPH_BASE}/users/${encodeURIComponent(mailbox)}`;

// A request sent with responseType 'text' (getMessageAsEml) gets the JSON error body as a string.
const parseBody = (data: unknown): unknown => {
  if (typeof data !== 'string') return data;
  try {
    return JSON.parse(data);
  } catch {
    return undefined;
  }
};

/**
 * Adds the Microsoft Graph error code and message to a failed request and rethrows the same
 * error, so its HTTP status and response (with Retry-After) are kept.
 */
export const withGraphError = (error: unknown): never => {
  if (isAxiosError(error)) {
    const data = parseBody(error.response?.data) as {
      error?: { code?: unknown; message?: unknown };
    };
    const code = typeof data?.error?.code === 'string' ? data.error.code : undefined;
    const message = typeof data?.error?.message === 'string' ? data.error.message.trim() : '';
    if (code || message) {
      error.message = `${error.message}: ${[code, message].filter(Boolean).join(': ')}`;
    }
  }
  throw error;
};
