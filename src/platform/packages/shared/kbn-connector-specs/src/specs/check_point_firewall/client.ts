/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import type { ActionContext } from '../../connector_spec';
import { API_PREFIX } from './constants';

export type JsonObject = Record<string, unknown>;

// The API key travels only in the login body. The auth type also sets it as a default
// Authorization header, so every request removes that header.
const NO_AUTH_HEADER = { Authorization: null };

// The config schema already trims domain and apiVersion.
const apiVersion = (ctx: ActionContext): string => (ctx.config?.apiVersion as string) ?? '';

/** Without an API version the server answers with its newest version. */
export const commandUrl = (ctx: ActionContext, command: string): string => {
  const version = apiVersion(ctx);
  return `${new URL(String(ctx.config?.url)).origin}${API_PREFIX}${
    version ? `/v${version}` : ''
  }/${command}`;
};

/** Drops undefined values so only the inputs the caller gave are sent. */
export const compact = (body: JsonObject): JsonObject =>
  Object.fromEntries(Object.entries(body).filter(([, value]) => value !== undefined));

/**
 * Keeps the platform error (status and headers stay on error.response) and adds the action
 * name and the code and message of the Check Point error body to its message.
 */
const withActionContext = (
  ctx: ActionContext,
  action: string,
  error: unknown,
  step = ''
): unknown => {
  if (error instanceof Error) {
    const data = (error as { response?: { data?: { code?: unknown; message?: unknown } } }).response
      ?.data;
    const vendor =
      data && typeof data.code === 'string' ? ` (${data.code}: ${String(data.message ?? '')})` : '';
    const version = apiVersion(ctx);
    const hint =
      data?.code === 'err_unknown_api_version' && version
        ? `. The server does not support API version ${version}; clear 'API version' or pick a version listed by the server.`
        : '';
    error.message = `Check Point ${action}${step} failed: ${error.message}${vendor}${hint}`;
  }
  return error;
};

/**
 * Logs in with the API key. continue-last-session resumes the administrator's open session,
 * so edits staged by earlier calls stay in it until publishSession or discardSession. The
 * connector never logs out. Returns the login reply (sid, api-server-version, ...).
 */
export const login = async (ctx: ActionContext, action: string): Promise<JsonObject> => {
  const domain = (ctx.config?.domain as string) ?? '';
  let data: unknown;
  try {
    ({ data } = await ctx.client.post(
      commandUrl(ctx, 'login'),
      {
        'api-key': ctx.secrets?.apiKey,
        'continue-last-session': true,
        ...(domain ? { domain } : {}),
      },
      // The API key is in the body, which a 307 or 308 redirect would send to the new host.
      { headers: NO_AUTH_HEADER, maxRedirects: 0 }
    ));
  } catch (error) {
    throw withActionContext(ctx, action, error, ' login');
  }
  const reply = (data ?? {}) as JsonObject;
  if (typeof reply.sid !== 'string' || reply.sid === '') {
    throw new Error(
      `Check Point ${action} login failed: the reply has no session id. Check that the URL is the address of the management server.`
    );
  }
  return reply;
};

/** Sends one command in the session of a login reply. */
export const send = async <T = JsonObject>(
  ctx: ActionContext,
  action: string,
  sid: string,
  command: string,
  body: JsonObject
): Promise<T> => {
  try {
    const { data } = await ctx.client.post<T>(commandUrl(ctx, command), body, {
      headers: { ...NO_AUTH_HEADER, 'X-chkp-sid': sid },
    });
    return data;
  } catch (error) {
    throw withActionContext(ctx, action, error);
  }
};

/** Logs in and sends one command. */
export const runCommand = async <T = JsonObject>(
  ctx: ActionContext,
  action: string,
  command: string,
  body: JsonObject
): Promise<T> => {
  const { sid } = await login(ctx, action);
  return send<T>(ctx, action, String(sid), command, body);
};
