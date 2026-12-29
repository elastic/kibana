/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { timeoutSignal } from '@kbn/std';
import { HttpStatusError } from './http_status_error';

export interface FetchTextOptions {
  readonly headers?: Readonly<Record<string, string>>;
  readonly timeoutMs?: number;
  readonly maxBytes?: number;
}

// A vendor that doesn't answer fails its own fetch, not the whole run.
const FETCH_TIMEOUT_MS = 120_000;

// Microsoft Graph's spec, the largest, is about 46 MB.
const MAX_RESPONSE_BYTES = 256 * 1024 * 1024;

const readBounded = async (response: Response, url: string, maxBytes: number): Promise<string> => {
  if (Number(response.headers.get('content-length')) > maxBytes) {
    throw new Error(`${url} is larger than ${maxBytes} bytes`);
  }
  const chunks: Uint8Array[] = [];
  let size = 0;
  for await (const chunk of response.body ?? []) {
    size += chunk.byteLength;
    if (size > maxBytes) {
      throw new Error(`${url} is larger than ${maxBytes} bytes`);
    }
    chunks.push(chunk);
  }
  return Buffer.concat(chunks).toString('utf8');
};

/** Fetches a text document, up to a size and within a time. A status other than 2xx fails. */
export const fetchTextWith = async (
  url: string,
  { headers, timeoutMs = FETCH_TIMEOUT_MS, maxBytes = MAX_RESPONSE_BYTES }: FetchTextOptions
): Promise<string> => {
  const deadline = timeoutSignal(timeoutMs);
  try {
    const response = await fetch(url, { signal: deadline, headers });
    if (!response.ok) {
      throw new HttpStatusError(response.status, response.statusText);
    }
    return await readBounded(response, url, maxBytes);
  } finally {
    deadline.dispose();
  }
};

/**
 * Fetches a vendor's spec or page. Specs choose the URLs this reads, through their `$ref`s, so it
 * sends no credentials.
 */
export const fetchText = (url: string): Promise<string> => fetchTextWith(url, {});
