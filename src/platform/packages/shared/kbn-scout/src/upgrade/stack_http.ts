/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import type { ScoutTestConfig } from '../types';

export interface JsonResponse<T> {
  httpStatus: number;
  body: T;
}

export const joinUrl = (base: string, path: string): string => `${base.replace(/\/+$/, '')}${path}`;

/** Sends a GET with basic auth and returns the JSON body with the HTTP status, also for an error status. */
export const fetchJson = async <T>(
  url: string,
  { username, password }: ScoutTestConfig['auth']
): Promise<JsonResponse<T>> => {
  const response = await fetch(url, {
    headers: {
      authorization: `Basic ${Buffer.from(`${username}:${password}`).toString('base64')}`,
    },
  });
  const text = await response.text();
  try {
    return { httpStatus: response.status, body: JSON.parse(text) };
  } catch {
    throw new Error(
      `GET ${url} answered with status ${response.status} and a body that is not JSON`
    );
  }
};
