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
import { API_HOSTS, DEFAULT_REGION } from './constants';

export type Params = Record<string, string | number | boolean | undefined>;

/** The Secure Access API origin of the configured region. */
export const getApiOrigin = (ctx: ActionContext): string =>
  `https://${API_HOSTS[(ctx.config?.region as Region | undefined) ?? DEFAULT_REGION]}`;

/** The absolute URL of an API path, for example /policies/v2/destinationlists. */
export const apiUrl = (ctx: ActionContext, path: string): string => `${getApiOrigin(ctx)}${path}`;

/** Drops undefined values so only the inputs the caller gave are sent. */
export const compact = (params: Params): Params =>
  Object.fromEntries(Object.entries(params).filter(([, value]) => value !== undefined));
