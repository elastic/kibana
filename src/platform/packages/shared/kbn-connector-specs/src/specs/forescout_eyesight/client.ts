/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import type { ActionContext } from '../../connector_spec';

type JsonObject = Record<string, unknown>;

export const forescoutUrl = (ctx: ActionContext, path: string): string =>
  `${String(ctx.config?.url ?? '').replace(/\/+$/, '')}${path}`;

/**
 * Parses a Forescout JSON body. Policy and rule ids have up to 19 digits and do not fit a
 * JavaScript number, so an integer that is not a safe integer is kept as the digits Forescout sent.
 */
export const parseForescoutJson = (body: unknown): unknown => {
  if (typeof body !== 'string') return body;
  if (body.trim() === '') return null;
  return JSON.parse(body, (_key, value, context?: { source?: string }) =>
    typeof value === 'number' &&
    !Number.isSafeInteger(value) &&
    context?.source !== undefined &&
    /^-?\d+$/.test(context.source)
      ? context.source
      : value
  );
};

export const statusOf = (error: unknown): number | undefined =>
  (error as { response?: { status?: number } } | undefined)?.response?.status;

/** Sends one GET (the auth type signs in first) and returns the parsed body; a failed GET is thrown unchanged. */
export const forescoutGet = async (
  ctx: ActionContext,
  path: string,
  params?: Record<string, string>
): Promise<unknown> => {
  const response = await ctx.client.get<string>(forescoutUrl(ctx, path), {
    params,
    headers: { Accept: 'application/hal+json' },
    responseType: 'text',
  });
  return parseForescoutJson(response.data);
};

/** A Forescout object without its HAL `links`. */
export const withoutLinks = (item: unknown): unknown =>
  item && typeof item === 'object' && !Array.isArray(item)
    ? Object.fromEntries(Object.entries(item as JsonObject).filter(([key]) => key !== 'links'))
    : item;

/** The list under `key` of a Forescout body (or the body itself when it is a list), without links. */
export const listOf = (data: unknown, key: string, actionName: string): unknown[] => {
  const list = Array.isArray(data) ? data : (data as JsonObject | null)?.[key];
  if (!Array.isArray(list)) {
    throw new Error(`${actionName}: Forescout returned no ${key} list`);
  }
  return list.map(withoutLinks);
};
