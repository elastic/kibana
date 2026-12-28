/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import type { ActionContext } from '../../connector_spec';
import { defineEndpoints, resolveServerUrl } from '../../endpoints/resolve_endpoints';
import endpointsJson from './endpoints.json';

export const ENDPOINTS = defineEndpoints(endpointsJson);

/** Token URL of every region: the only token URLs the auth config accepts. */
export const TOKEN_URLS: readonly string[] = ENDPOINTS.servers
  .filter(({ purpose }) => purpose === 'token')
  .map(({ url }) => url);

/** Token URL of the default region. */
export const DEFAULT_TOKEN_URL = resolveServerUrl(ENDPOINTS, {}, 'globalToken');

export type Params = Record<string, string | number | boolean | undefined>;

/** The Secure Access API origin of the configured region. */
export const getApiOrigin = (ctx: ActionContext): string => resolveServerUrl(ENDPOINTS, ctx.config);

/** The absolute URL of an API path, for example /policies/v2/destinationlists. */
export const apiUrl = (ctx: ActionContext, path: string): string => `${getApiOrigin(ctx)}${path}`;

/** Drops undefined values so only the inputs the caller gave are sent. */
export const compact = (params: Params): Params =>
  Object.fromEntries(Object.entries(params).filter(([, value]) => value !== undefined));
