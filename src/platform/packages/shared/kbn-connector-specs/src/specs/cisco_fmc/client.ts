/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

/**
 * FMC API requests. The `basic_login_header_token` auth type signs in at /auth/generatetoken and
 * sends the access token on every request; this module builds the URLs and reads the default
 * domain.
 */

import type { ActionContext } from '../../connector_spec';
import { CONFIG_PATH, DOMAIN_INFO_PATH, GLOBAL_DOMAIN_NAME } from './constants';

type Method = 'GET' | 'POST' | 'PUT';
export type Params = Record<string, string | number | boolean | undefined>;
export type JsonObject = Record<string, unknown>;

/** The FMC origin from the connector config; the connector adds every path. */
export const getOrigin = (ctx: ActionContext): string => new URL(String(ctx.config?.url)).origin;

export interface FmcRequest {
  /** Name of the action, used in error messages. */
  action: string;
  method: Method;
  /** Path below /api/fmc_config/v1/domain/{domainUUID}, or an absolute API path with `platform`. */
  path: string;
  /** Sends `path` as is (fmc_platform API), without a domain. */
  platform?: boolean;
  domainUUID?: string;
  params?: Params;
  data?: unknown;
}

/**
 * The domain an action uses when it gets no domainUUID: Global, or the only domain the user can
 * access. FMC lists the domains of the user at /info/domain.
 */
const defaultDomain = async (ctx: ActionContext, origin: string, action: string) => {
  const { data } = await ctx.client.get<{
    items?: Array<{ uuid?: string; name?: string }>;
  }>(`${origin}${DOMAIN_INFO_PATH}`);
  const domains = data?.items ?? [];
  const domain =
    domains.find(({ name }) => name === GLOBAL_DOMAIN_NAME) ??
    (domains.length === 1 ? domains[0] : undefined);
  if (!domain?.uuid) {
    throw new Error(
      `${action}: FMC lists ${domains.length} domains for this user and none is ${GLOBAL_DOMAIN_NAME}; pass domainUUID.`
    );
  }
  return domain.uuid;
};

/**
 * Adds the action, the status and FMC's own description (error.messages[] in the response body,
 * which the axios message does not carry) to the front of the message of an HTTP failure. The
 * axios error itself, with its response, is kept.
 */
const withFmcDetail = (action: string, error: unknown): unknown => {
  const response = (error as { response?: { status?: number; data?: unknown } } | undefined)
    ?.response;
  if (!(error instanceof Error) || typeof response?.status !== 'number') return error;
  const messages = (response.data as { error?: { messages?: unknown } } | undefined)?.error
    ?.messages;
  const descriptions = (Array.isArray(messages) ? messages : [])
    .map((item) => (item as { description?: unknown } | undefined)?.description)
    .filter((text): text is string => typeof text === 'string' && text.trim() !== '');
  const detail = descriptions.length > 0 ? `: ${descriptions.join('; ')}` : '';
  error.message = `Cisco FMC ${action} failed (status ${response.status}${detail}): ${error.message}`;
  return error;
};

/** Sends one FMC API request; the auth type adds the access token. */
export const fmcRequest = async <T = JsonObject>(
  ctx: ActionContext,
  req: FmcRequest
): Promise<T> => {
  const origin = getOrigin(ctx);
  try {
    const url = req.platform
      ? `${origin}${req.path}`
      : `${origin}${CONFIG_PATH}/${encodeURIComponent(
          req.domainUUID ?? (await defaultDomain(ctx, origin, req.action))
        )}${req.path}`;
    const response = await ctx.client.request<T>({
      method: req.method,
      url,
      params: req.params,
      data: req.data,
    });
    return response.data;
  } catch (error) {
    throw withFmcDetail(req.action, error);
  }
};

const stripLinks = (value: unknown): unknown => {
  if (Array.isArray(value)) return value.map(stripLinks);
  if (!value || typeof value !== 'object') return value;
  return Object.fromEntries(
    Object.entries(value)
      .filter(([key]) => key !== 'links')
      .map(([key, item]) => [key, stripLinks(item)])
  );
};

/** An FMC object without its `links` (self URLs of the appliance), at every level. */
export const withoutLinks = (data: unknown): JsonObject => {
  if (!data || typeof data !== 'object' || Array.isArray(data)) return {};
  return stripLinks(data) as JsonObject;
};

/** The paging fields of an FMC list response. */
export const pagingOf = (data: unknown) => {
  const paging = (data as { paging?: JsonObject } | undefined)?.paging ?? {};
  const num = (value: unknown) => (typeof value === 'number' ? value : null);
  return {
    offset: num(paging.offset),
    limit: num(paging.limit),
    count: num(paging.count),
    pages: num(paging.pages),
  };
};

export interface PageInput {
  limit?: number;
  offset?: number;
  expanded?: boolean;
  domainUUID?: string;
}

/** Reads one page of an FMC collection; the caller pages with offset. */
export const readPage = async (
  ctx: ActionContext,
  action: string,
  path: string,
  input: PageInput,
  extra: Params = {}
) => {
  const data = await fmcRequest(ctx, {
    action,
    method: 'GET',
    path,
    domainUUID: input.domainUUID,
    params: {
      offset: input.offset,
      limit: input.limit,
      expanded: input.expanded,
      ...extra,
    },
  });
  const items = Array.isArray(data.items) ? data.items.map(withoutLinks) : [];
  return { items, paging: pagingOf(data) };
};

export const idSegment = (value: string): string => encodeURIComponent(value);
