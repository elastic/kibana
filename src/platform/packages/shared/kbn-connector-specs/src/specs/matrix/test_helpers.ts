/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import type { ActionContext } from '../../connector_spec';

export const HOMESERVER_URL = 'https://matrix.example.com';
export const API_URL = `${HOMESERVER_URL}/_matrix/client`;

/** An axios-shaped rejection, as a handler receives it. */
export const httpError = (status: number, data?: unknown) =>
  Object.assign(new Error(`Request failed with status code ${status}`), {
    isAxiosError: true,
    response: { status, data },
  });

export const mockCtx = (request: jest.Mock, homeserverUrl = HOMESERVER_URL): ActionContext =>
  ({ client: { request }, config: { homeserverUrl } }) as unknown as ActionContext;
