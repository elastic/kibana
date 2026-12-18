/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { timeoutSignal } from '@kbn/std';
import { createFailError } from '@kbn/dev-cli-errors';

import type { Connection } from './connection';

const REQUEST_TIMEOUT_MS = 120_000;
const PUBLIC_API_VERSION = '2023-10-31';

export interface KibanaResult {
  readonly status: number;
  readonly data: unknown;
}

export const isOk = (status: number): boolean => status >= 200 && status < 300;

const responseMessage = (data: unknown): string => {
  if (typeof data === 'string') {
    return data.slice(0, 500);
  }
  if (typeof data === 'object' && data !== null && 'message' in data) {
    const message = (data as { message?: unknown }).message;
    if (typeof message === 'string') {
      return message.slice(0, 500);
    }
  }
  try {
    return JSON.stringify(data).slice(0, 500);
  } catch {
    return String(data);
  }
};

export const scaffoldRequestError = (
  method: string,
  path: string,
  status: number,
  data: unknown
): Error => createFailError(`${method} ${path} failed (${status}): ${responseMessage(data)}`);

export class KibanaClient {
  constructor(private readonly connection: Connection) {}

  public(method: string, path: string, body?: unknown): Promise<KibanaResult> {
    return this.request(method, path, body);
  }

  private async request(method: string, path: string, body?: unknown): Promise<KibanaResult> {
    const { kibanaUrl, space, username, password } = this.connection;
    const spacePath = space === 'default' ? path : `/s/${encodeURIComponent(space)}${path}`;
    const headers: Record<string, string> = {
      Authorization: `Basic ${Buffer.from(`${username}:${password}`).toString('base64')}`,
      'elastic-api-version': PUBLIC_API_VERSION,
      'kbn-xsrf': 'true',
      'x-elastic-internal-origin': 'Kibana',
    };
    if (body !== undefined) {
      headers['Content-Type'] = 'application/json';
    }

    let response: Response;
    try {
      const deadline = timeoutSignal(REQUEST_TIMEOUT_MS);
      try {
        response = await fetch(`${kibanaUrl}${spacePath}`, {
          method,
          redirect: 'manual',
          signal: deadline,
          headers,
          ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
        });
      } finally {
        deadline.dispose();
      }
    } catch (err) {
      const name = err instanceof Error ? err.name : '';
      if (name === 'AbortError' || name === 'TimeoutError') {
        throw createFailError(
          `${method} ${path} timed out after ${REQUEST_TIMEOUT_MS}ms. Is Kibana reachable at ${kibanaUrl}?`
        );
      }
      throw err;
    }

    if (response.status >= 300 && response.status < 400) {
      const location = response.headers.get('location') ?? '';
      throw createFailError(
        `${method} ${path} redirected to ${location}. Pass --kibana-url including the dev base path.`
      );
    }

    const contentType = response.headers.get('content-type') ?? '';
    const data = contentType.includes('application/json')
      ? await response.json().catch(() => null)
      : await response.text().catch(() => null);
    return { status: response.status, data };
  }
}
