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

const BAN_LIST_PATH = '/papi/v1/banned-ip-list/addresses';
const MAX_FIREWALL_MESSAGE_LENGTH = 500;

export interface StaticBan {
  address: string;
}

export interface DynamicBan extends StaticBan {
  durationSeconds: number;
  end: string;
}

export interface BanList {
  dynamic: DynamicBan[];
  static: StaticBan[];
}

/** One ban list entry as SNS sends it: either a single address or a range. */
interface RawBan {
  ip?: string;
  start_ip?: string;
  end_ip?: string;
}

interface SnsBody {
  success?: boolean;
  result?: { code?: string; message?: string; value?: unknown };
}

/** The firewall's own explanation of a failure, when the body carries one. */
const firewallMessage = (body: unknown): string | undefined => {
  const result = (body as SnsBody | undefined)?.result;
  return result?.message
    ? `${result.message.slice(0, MAX_FIREWALL_MESSAGE_LENGTH)} (${result.code})`
    : undefined;
};

// A PUT without an address replaces the whole ban list, so the type does not let one be built.
export type SnsRequest =
  | { method: 'GET'; address?: string }
  | { method: 'PUT'; address: string; data: { duration_s: number } }
  | { method: 'DELETE'; address: string };

/**
 * Sends exactly one SNS API request and returns its `result.value`, or `undefined` for a 204,
 * which SNS documents only for DELETE.
 */
export const snsRequest = async (ctx: ActionContext, request: SnsRequest): Promise<unknown> => {
  const { method, address } = request;
  const { apiUrl } = ctx.config as { apiUrl: string };
  // ':' is allowed in a path segment (RFC 3986) and Stormshield's own client sends it unencoded.
  const segment =
    address === undefined ? '' : `/${encodeURIComponent(address).replace(/%3A/g, ':')}`;
  try {
    const response = await ctx.client.request<SnsBody>({
      method,
      url: `${new URL(apiUrl).origin}${BAN_LIST_PATH}${segment}`,
      // No `data` key without a body: the DELETE route does not handle Content-Length.
      ...('data' in request ? { data: request.data } : {}),
      // A followed 303 turns a PUT or a DELETE into a GET, whose answer looks like a success.
      maxRedirects: 0,
    });
    if (method === 'DELETE' && response.status === 204) {
      return undefined;
    }
    // A portal or a proxy can answer 200 to a ban, which must not read as a success.
    if (response.data?.success !== true) {
      const message = firewallMessage(response.data);
      throw new Error(
        message
          ? `SNS answered HTTP ${response.status} with an error: ${message}`
          : `SNS answered HTTP ${response.status}, but not with an SNS API response. Check that the configured URL points at the firewall and not at a portal or a proxy.`
      );
    }
    return response.data.result?.value;
  } catch (error) {
    if (isAxiosError(error)) {
      const message = firewallMessage(error.response?.data);
      if (message) {
        error.message = `${error.message}: ${message}`;
      }
    }
    throw error;
  }
};

const toAddress = ({ ip, start_ip: start, end_ip: end }: RawBan): string => ip ?? `${start}-${end}`;

/** Turns the value of a ban list read into one address string per entry. */
export const parseBanList = (value: unknown): BanList => {
  const list = value as {
    dynamic: Array<RawBan & { duration_s: number; end: string }>;
    static: RawBan[];
  };
  return {
    dynamic: list.dynamic.map((ban) => ({
      address: toAddress(ban),
      durationSeconds: ban.duration_s,
      end: ban.end,
    })),
    static: list.static.map((ban) => ({ address: toAddress(ban) })),
  };
};

/** True only for the documented answer about an address that is not banned: 404 ENOTFOUND. */
export const isNotBannedError = (error: unknown): boolean =>
  isAxiosError<SnsBody>(error) &&
  error.response?.status === 404 &&
  error.response.data?.result?.code === 'ENOTFOUND';
