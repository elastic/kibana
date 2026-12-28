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
import { API_PREFIX } from './constants';
import endpointsJson from './endpoints.json';

export const ENDPOINTS = defineEndpoints(endpointsJson);

export type Params = Record<string, string | number | string[] | undefined>;

/** The Abnormal REST API origin of the configured region. */
export const getApiOrigin = (ctx: ActionContext): string => resolveServerUrl(ENDPOINTS, ctx.config);

/** The absolute URL of a path below /v1; every path segment is encoded. */
export const apiUrl = (ctx: ActionContext, ...segments: Array<string | number>): string =>
  `${getApiOrigin(ctx)}${API_PREFIX}/${segments.map((segment) => encodeURIComponent(segment)).join('/')}`;

/** GET one Abnormal resource or page; array parameters repeat (status=a&status=b). */
export const getJson = async (
  ctx: ActionContext,
  segments: Array<string | number>,
  params?: Params
) => {
  const { data } = await ctx.client.get(apiUrl(ctx, ...segments), {
    ...(params ? { params, paramsSerializer: { indexes: null } } : {}),
  });
  return data;
};
