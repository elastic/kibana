/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import type { ActionContext } from '../../connector_spec';
import { isRecord } from '../../lib/is_record';
import { resolveServerUrl } from '../../endpoints/resolve_endpoints';
import { API_PREFIX, DEFAULT_REGION, ENDPOINTS, REGIONS } from './constants';

export type Params = Record<string, string | number | undefined>;
type JsonObject = Record<string, unknown>;

const isRegion = (value: unknown): value is string => REGIONS.some((region) => region === value);

/** The PingOne Platform API origin of the configured region. */
export const getApiOrigin = (ctx: ActionContext): string => {
  const region = ctx.config?.region;
  return resolveServerUrl(ENDPOINTS, { region: isRegion(region) ? region : DEFAULT_REGION });
};

/** The absolute URL of a path below /v1. */
export const apiUrl = (ctx: ActionContext, path: string): string =>
  `${getApiOrigin(ctx)}${API_PREFIX}${path}`;

export const environmentPath = (ctx: ActionContext): string =>
  `/environments/${encodeURIComponent(String(ctx.config?.environmentId))}`;

export const userPath = (ctx: ActionContext, userId: string): string =>
  `${environmentPath(ctx)}/users/${encodeURIComponent(userId)}`;

/**
 * Checks a caller-supplied nextLink: it must be on the configured API origin and on the action's
 * own path, so the access token is never sent anywhere else. Returns the URL to request.
 */
export const checkNextLink = (ctx: ActionContext, nextLink: string, path: string): string => {
  let parsed: URL;
  try {
    parsed = new URL(nextLink);
  } catch {
    throw new Error('nextLink is not a valid URL; pass the next value returned by this action');
  }
  if (parsed.origin !== getApiOrigin(ctx) || parsed.pathname !== `${API_PREFIX}${path}`) {
    throw new Error(
      'nextLink must point to the same PingOne API and path as this action; pass the next value returned by this action'
    );
  }
  return parsed.href;
};

/** PingOne's next link of a page, or null. */
export const nextLinkOf = (data: unknown): string | null => {
  const href = (data as { _links?: { next?: { href?: unknown } } } | undefined)?._links?.next?.href;
  return typeof href === 'string' && href !== '' ? href : null;
};

/** Escapes a value for a double-quoted SCIM filter string. */
export const scimString = (value: string): string =>
  `"${value.replace(/\\/g, '\\\\').replace(/"/g, '\\"')}"`;

/** The items of a HAL collection (`_embedded.<name>`), or an empty list. */
export const embedded = (data: unknown, name: string): JsonObject[] => {
  const list = (data as { _embedded?: Record<string, unknown> } | undefined)?._embedded?.[name];
  return Array.isArray(list)
    ? list.filter((item): item is JsonObject => !!item && typeof item === 'object')
    : [];
};

/** A PingOne object without its HAL `_links` (and `_embedded`). */
export const withoutLinks = (item: JsonObject): JsonObject =>
  Object.fromEntries(
    Object.entries(item).filter(([key]) => key !== '_links' && key !== '_embedded')
  );

export const objectOrEmpty = (value: unknown): JsonObject =>
  isRecord(value) ? (value as JsonObject) : {};

export const numberOrNull = (value: unknown): number | null =>
  typeof value === 'number' && Number.isFinite(value) ? value : null;

export const stringOrNull = (value: unknown): string | null =>
  typeof value === 'string' ? value : null;
