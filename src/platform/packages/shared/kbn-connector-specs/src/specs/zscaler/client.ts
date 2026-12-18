/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import type { ActionContext } from '../../connector_spec';
import type { Cloud } from './constants';
import { CLOUDS, ZIA_PATH } from './constants';

/** The absolute URL of a ZIA API path on the OneAPI host of the configured cloud. */
export const apiUrl = (ctx: ActionContext, path: string): string => {
  const region = ctx.config?.region as Cloud;
  return `https://${CLOUDS[region].apiHost}${ZIA_PATH}${path}`;
};

/** The string entries of a list field, or an empty list when ZIA leaves it out. */
export const stringList = (data: unknown, field: string): string[] => {
  const list = (data as Record<string, unknown> | undefined)?.[field];
  return Array.isArray(list) ? list.filter((item): item is string => typeof item === 'string') : [];
};
