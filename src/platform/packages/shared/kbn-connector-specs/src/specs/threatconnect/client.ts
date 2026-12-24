/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import type { AxiosRequestConfig } from 'axios';
import { isAxiosError } from 'axios';
import type { ActionContext } from '../../connector_spec';
import { API_PREFIX } from './constants';

export type Params = Record<string, string | number | string[] | undefined>;

/** The ThreatConnect API v3 base: the origin of the configured URL plus /api/v3. */
export const getApiBase = (ctx: ActionContext): string =>
  `${new URL(ctx.config?.url as string).origin}${API_PREFIX}`;

/** The absolute URL of a path below /api/v3; every path segment is encoded. */
export const apiUrl = (ctx: ActionContext, ...segments: Array<string | number>): string =>
  `${getApiBase(ctx)}/${segments.map((segment) => encodeURIComponent(segment)).join('/')}`;

/**
 * Keeps the axios error (status and response stay on it) and puts the action name, the HTTP
 * status and ThreatConnect's own message in front, for example
 * `createIndicator: 400 Invalid Indicator Type`.
 */
export const withVendorMessage =
  (action: string) =>
  (error: unknown): never => {
    if (isAxiosError(error) && error.response) {
      const data = error.response.data as { message?: unknown } | undefined;
      const text = typeof data?.message === 'string' ? data.message.trim() : '';
      error.message = `${action}: ${error.response.status} ${text || error.message}`;
    }
    throw error;
  };

/** One request to ThreatConnect; array params repeat (fields=tags&fields=attributes). */
export const tcRequest = async (
  ctx: ActionContext,
  action: string,
  config: AxiosRequestConfig & { params?: Params }
) => {
  const { data } = await ctx.client
    .request({
      ...config,
      ...(config.params ? { paramsSerializer: { indexes: null } } : {}),
    })
    .catch(withVendorMessage(action));
  return data;
};

/** A TQL string literal: backslash before \ " ' and ` (ThreatConnect TQL escaping), in double quotes. */
export const tqlString = (value: string): string => `"${value.replace(/[\\"'`]/g, '\\$&')}"`;

/** Joins TQL clauses with AND; the caller's free expression is wrapped in parentheses. */
export const buildTql = (free: string | undefined, clauses: string[]): string | undefined => {
  const all = [...(free ? [`(${free})`] : []), ...clauses];
  return all.length > 0 ? all.join(' AND ') : undefined;
};

/** Only the owner query parameter, when one is given. */
export const ownerParams = (owner: string | undefined): Params | undefined =>
  owner !== undefined ? { owner } : undefined;

/** `{ type, name }` as ThreatConnect's assignee shape. */
export const toAssignee = (assignee: { type: 'User' | 'Group' | 'None'; name?: string }) => {
  if (assignee.type === 'User') return { type: 'User', data: { userName: assignee.name } };
  if (assignee.type === 'Group') return { type: 'Group', data: { name: assignee.name } };
  return { type: 'None' };
};

/** `['a', 'b']` as ThreatConnect's `{ data: [{ name: 'a' }, { name: 'b' }] }`. */
export const namedList = (names: string[]) => ({ data: names.map((name) => ({ name })) });
