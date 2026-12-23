/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { timeoutSignal } from '@kbn/std';
import type { FlowSend } from './flow';

const REQUEST_TIMEOUT_MS = 30_000;

export const basicAuthorization = (username: string, password: string): string =>
  `Basic ${Buffer.from(`${username}:${password}`).toString('base64')}`;

/**
 * A {@link FlowSend} over `fetch`. The authorization is read per request, so the caller can switch
 * from the user's credentials to an API key.
 */
export const createKibanaSend =
  ({
    kibanaUrl,
    getAuthorization,
  }: {
    kibanaUrl: string;
    getAuthorization: () => string;
  }): FlowSend =>
  async ({ method, path, headers, body }) => {
    const deadline = timeoutSignal(REQUEST_TIMEOUT_MS);
    try {
      let response: Response;
      try {
        response = await fetch(`${kibanaUrl}${path}`, {
          method,
          signal: deadline,
          headers: {
            'Content-Type': 'application/json',
            Authorization: getAuthorization(),
            ...headers,
          },
          ...(body ? { body: JSON.stringify(body) } : {}),
        });
      } catch (error) {
        const name = error instanceof Error ? error.name : '';
        if (name === 'AbortError' || name === 'TimeoutError') {
          throw new Error(
            `${method} ${path} timed out after ${REQUEST_TIMEOUT_MS}ms, is Kibana reachable at ${kibanaUrl}?`
          );
        }
        throw error;
      }

      const contentType = response.headers.get('content-type') ?? '';
      const parsed = contentType.includes('application/json')
        ? await response.json().catch(() => null)
        : await response.text().catch(() => null);
      const responseHeaders: Record<string, string> = {};
      response.headers.forEach((value, key) => {
        responseHeaders[key] = value;
      });
      return { status: response.status, body: parsed, headers: responseHeaders };
    } finally {
      deadline.dispose();
    }
  };
