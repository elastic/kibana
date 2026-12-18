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

/** The server answers every command at its newest API version. */
export const commandUrl = (ctx: ActionContext, command: string): string =>
  `${new URL(String(ctx.config?.url)).origin}${API_PREFIX}/${command}`;

/** Drops undefined values so only the inputs the caller gave are sent. */
export const compact = (body: JsonObject): JsonObject =>
  Object.fromEntries(Object.entries(body).filter(([, value]) => value !== undefined));

/**
 * Keeps the platform error (status and headers stay on error.response) and adds the action
 * name and the code and message of the Check Point error body to its message.
 */
const withActionContext = (action: string, error: unknown, step = ''): unknown => {
  if (error instanceof Error) {
    const data = (error as { response?: { data?: { code?: unknown; message?: unknown } } }).response
      ?.data;
    const vendor =
      data && typeof data.code === 'string' ? ` (${data.code}: ${String(data.message ?? '')})` : '';
    error.message = `Check Point ${action}${step} failed: ${error.message}${vendor}`;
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
    throw withActionContext(action, error, ' login');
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
    throw withActionContext(action, error);
  }
};

// The cached session id is dropped this long before the server's idle timeout.
const SESSION_MARGIN_SEC = 60;
const WRONG_SESSION_CODE = 'generic_err_wrong_session_id';

const isWrongSession = (error: unknown): boolean =>
  (error as { response?: { data?: { code?: unknown } } })?.response?.data?.code ===
  WRONG_SESSION_CODE;

/**
 * Returns the session id of this connector: the cached one, or a new login whose id is cached
 * until shortly before the server's idle timeout. Without a session cache (per-user connectors,
 * the test of an unsaved connector) every call logs in.
 */
const getSession = async (
  ctx: ActionContext,
  action: string
): Promise<{ sid: string; cached: boolean }> => {
  const cached = await ctx.sessionCache?.get();
  if (cached) {
    return { sid: cached, cached: true };
  }
  const reply = await login(ctx, action);
  const sid = String(reply.sid);
  const timeout = Number(reply['session-timeout']);
  if (Number.isFinite(timeout) && timeout > SESSION_MARGIN_SEC) {
    await ctx.sessionCache?.set(sid, { expiresInSec: timeout - SESSION_MARGIN_SEC });
  }
  return { sid, cached: false };
};

/**
 * Sends one command in the connector's session. A cached session id the server no longer knows
 * is dropped and the command is sent once more in a new session.
 */
export const runCommand = async <T = JsonObject>(
  ctx: ActionContext,
  action: string,
  command: string,
  body: JsonObject
): Promise<T> => {
  const { sid, cached } = await getSession(ctx, action);
  try {
    return await send<T>(ctx, action, sid, command, body);
  } catch (error) {
    if (!cached || !isWrongSession(error)) {
      throw error;
    }
    await ctx.sessionCache?.delete(sid);
    const fresh = await getSession(ctx, action);
    return send<T>(ctx, action, fresh.sid, command, body);
  }
};
