/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import type { AxiosResponse } from 'axios';
import type { ActionContext } from '../../connector_spec';
import { GITHUB_API_BASE, GITHUB_API_VERSION_HEADER } from './constants';
import { withoutUndefined } from './normalize';

/**
 * GETs a path of GitHub's REST API with the API version header. Parameters that are
 * `undefined` are not sent.
 */
export const githubRestGet = <T>(
  ctx: ActionContext,
  path: string,
  params?: Record<string, string | number | undefined>
): Promise<AxiosResponse<T>> =>
  ctx.client.get<T>(`${GITHUB_API_BASE}${path}`, {
    ...(params ? { params: withoutUndefined(params) } : {}),
    headers: GITHUB_API_VERSION_HEADER,
  });
