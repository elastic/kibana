/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { isAxiosError } from 'axios';
import { isObject } from 'lodash';
import type { ActionContext } from '../../connector_spec';

const API_PATH = '/api/v3.12';
const MAX_MESSAGE_LENGTH = 500;
export const NOT_THE_API =
  'WALLIX Bastion did not return an API response. Check that the Bastion URL points at the Bastion and not at a portal or a proxy.';
/** The characters that have a meaning in the `q` parameter. A backslash before one makes it text. */
const SEARCH_SYNTAX_PATTERN = /[\\&|()=!<>,*"']/g;

interface BastionErrorBody {
  error?: string;
  description?: string;
}

const withBastionMessage = (error: unknown): unknown => {
  if (isAxiosError<BastionErrorBody | null>(error)) {
    const { error: title, description } = error.response?.data ?? {};
    const message = [title, description].filter(Boolean).join(': ');
    if (message) {
      error.message = `${error.message}: ${message.slice(0, MAX_MESSAGE_LENGTH)}`;
    }
  }
  return error;
};

export interface BastionRequest {
  method: 'GET' | 'PUT' | 'POST';
  /** Path below /api/v3.12. */
  path: string;
  params?: Record<string, string | number | undefined>;
  data?: Record<string, unknown>;
}

/** Sends one request to the API, and adds the text of WALLIX to a failed one. */
export const bastionRequest = async <T = unknown>(
  ctx: ActionContext,
  { path, ...request }: BastionRequest
): Promise<T> => {
  const { url, username } = ctx.config as { url: string; username: string };
  const isRead = request.method === 'GET';
  try {
    const { data } = await ctx.client.request<T>({
      ...request,
      url: `${new URL(url).origin}${API_PATH}${path}`,
      // The auth type sends the key. WALLIX also needs the name of the user.
      headers: { 'X-Auth-User': username },
      // A redirect can turn a change into a read, whose response would look like a success.
      ...(isRead ? {} : { maxRedirects: 0 }),
    });
    // A portal or a proxy can respond 200 with a page. The API responds with JSON, and it can
    // respond to a change without a body.
    if ((isRead || data) && !isObject(data)) {
      throw new Error(NOT_THE_API);
    }
    return data;
  } catch (error) {
    throw withBastionMessage(error);
  }
};

/** The `q` parameter: every filter that has a value must match. */
export const searchQuery = (filters: Record<string, string | undefined>): string | undefined =>
  Object.entries(filters)
    .flatMap(([field, value]) =>
      value === undefined ? [] : `${field}=${value.replace(SEARCH_SYNTAX_PATTERN, '\\$&')}`
    )
    .join(' && ') || undefined;

/** The period of a list. WALLIX needs the name of the field that the two dates apply to. */
export const periodParams = (
  field: string,
  { fromDate, toDate }: { fromDate?: string; toDate?: string }
): BastionRequest['params'] =>
  fromDate || toDate ? { date_field: field, from_date: fromDate, to_date: toDate } : {};
