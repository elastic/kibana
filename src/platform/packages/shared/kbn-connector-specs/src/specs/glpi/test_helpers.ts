/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { AxiosError, AxiosHeaders } from 'axios';
import type { AxiosResponse, InternalAxiosRequestConfig } from 'axios';
import type { ActionContext } from '../../connector_spec';
import { Glpi } from './glpi';

/** A ctx whose HTTP client is the given mock. */
export const makeCtx = (request: jest.Mock, url = 'https://glpi.example.com'): ActionContext =>
  ({ client: { request }, config: { url } }) as unknown as ActionContext;

/** An axios-shaped error with the status and body on error.response. */
export const httpError = (status: number, data: unknown = {}): AxiosError => {
  const config: InternalAxiosRequestConfig = { headers: new AxiosHeaders() };
  const response: AxiosResponse = {
    status,
    statusText: String(status),
    data,
    headers: {},
    config,
  };
  return new AxiosError(
    `Request failed with status code ${status}`,
    String(status),
    config,
    {},
    response
  );
};

/** Calls an action's handler after parsing its input the way the executor does. */
export const run = async (name: string, request: jest.Mock, input: unknown): Promise<unknown> => {
  const action = Glpi.actions[name];
  return action.handler(makeCtx(request), action.input.parse(input));
};
