/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import type { ActionContext } from '../../connector_spec';
import type { Region } from './constants';
import { API_HOSTS, DEFAULT_REGION, MAX_SCAN_PAGES, PAGE_SIZE } from './constants';

export type Params = Record<string, string | number | boolean | undefined>;
export type JsonObject = Record<string, unknown>;

/** The Secure Access API origin of the configured region. */
export const getApiOrigin = (ctx: ActionContext): string =>
  `https://${API_HOSTS[(ctx.config?.region as Region | undefined) ?? DEFAULT_REGION]}`;

/** The absolute URL of an API path, for example /policies/v2/destinationlists. */
export const apiUrl = (ctx: ActionContext, path: string): string => `${getApiOrigin(ctx)}${path}`;

export const objectOrEmpty = (value: unknown): JsonObject =>
  value && typeof value === 'object' && !Array.isArray(value) ? (value as JsonObject) : {};

export const arrayOf = (value: unknown): JsonObject[] =>
  Array.isArray(value)
    ? value.filter((item): item is JsonObject => !!item && typeof item === 'object')
    : [];

export const numberOrNull = (value: unknown): number | null =>
  typeof value === 'number' && Number.isFinite(value) ? value : null;

/** Drops undefined values so only the inputs the caller gave are sent. */
export const compact = (params: Params): Params =>
  Object.fromEntries(Object.entries(params).filter(([, value]) => value !== undefined));

export interface ScanResult {
  pagesScanned: number;
  /** True when every entry of the collection was read; false when the scan stopped early or at the page cap. */
  complete: boolean;
  total: number | null;
  items: JsonObject[];
}

/**
 * Reads a page-numbered collection (`data`, `meta.total`) from page 1, 100 entries per page, until
 * `done` says the caller has what it needs, the total is reached or MAX_SCAN_PAGES pages were read.
 */
export const scanPages = async (
  ctx: ActionContext,
  path: string,
  done: (items: JsonObject[]) => boolean = () => false
): Promise<ScanResult> => {
  const items: JsonObject[] = [];
  let total: number | null = null;
  for (let page = 1; page <= MAX_SCAN_PAGES; page++) {
    const { data } = await ctx.client.get(apiUrl(ctx, path), {
      params: { page, limit: PAGE_SIZE },
    });
    const body = objectOrEmpty(data);
    const pageItems = arrayOf(body.data);
    items.push(...pageItems);
    total = numberOrNull(objectOrEmpty(body.meta).total);
    const lastPage = pageItems.length < PAGE_SIZE || (total !== null && items.length >= total);
    if (lastPage) return { pagesScanned: page, complete: true, total, items };
    if (done(items)) return { pagesScanned: page, complete: false, total, items };
  }
  return { pagesScanned: MAX_SCAN_PAGES, complete: false, total, items };
};

/** Case-insensitive key for matching names and destination values. */
export const matchKey = (value: unknown): string =>
  typeof value === 'string' ? value.trim().toLowerCase() : '';
