/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { isAxiosError } from 'axios';
import type { ActionContext } from '../../connector_spec';

const MAX_MESSAGE_LENGTH = 500;

/** The message of an EasyVista answer, when it gives one. */
const easyvistaMessage = (data: unknown): string | undefined => {
  const { error, message } = (data ?? {}) as { error?: unknown; message?: unknown };
  const text = [error, message].find(
    (value): value is string => typeof value === 'string' && value !== ''
  );
  return text?.slice(0, MAX_MESSAGE_LENGTH);
};

// Keeps the axios error itself: the executor reads the status on it. EasyVista answers 590 for a
// business error, and its message is then the only explanation.
const withEasyvistaMessage = (error: unknown): unknown => {
  if (isAxiosError(error)) {
    const message = easyvistaMessage(error.response?.data);
    if (message) {
      error.message = `${error.message}: ${message}`;
    }
  }
  return error;
};

export interface EasyVistaRequest {
  method: 'GET' | 'POST' | 'PUT';
  path: string;
  params?: Record<string, string | number | boolean | undefined>;
  data?: unknown;
}

/** Sends one EasyVista REST API call, with the access token that the auth type supplies. */
export const easyvistaRequest = async <T = unknown>(
  ctx: ActionContext,
  request: EasyVistaRequest
): Promise<T> => {
  const { url, accountId } = ctx.config as { url: string; accountId: string };
  try {
    const response = await ctx.client.request<T>({
      method: request.method,
      url: `${new URL(url).origin}/api/v1/${encodeURIComponent(accountId)}${request.path}`,
      params: request.params,
      data: request.data,
    });
    return response.data;
  } catch (error) {
    throw withEasyvistaMessage(error);
  }
};

export const ticketPath = (ticketNumber: string): string =>
  `/requests/${encodeURIComponent(ticketNumber)}`;

export interface TicketRef {
  ticketNumber: string;
  href: string;
}

/**
 * Returns the ticket a write points to, and throws when its link is missing, because a portal or a
 * proxy can also answer 200.
 */
export const toTicketRef = (data: unknown): TicketRef => {
  const { HREF: href } = (data ?? {}) as { HREF?: unknown };
  if (typeof href !== 'string' || !href) {
    const reason = easyvistaMessage(data);
    throw new Error(
      `EasyVista did not return the ticket link, so the change is not confirmed. Look for the ticket before trying again.${
        reason ? ` ${reason}` : ''
      }`
    );
  }
  return { ticketNumber: href.slice(href.lastIndexOf('/') + 1), href };
};
