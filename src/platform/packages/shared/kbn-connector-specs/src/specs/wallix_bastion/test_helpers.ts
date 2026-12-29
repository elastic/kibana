/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { AxiosError } from 'axios';
import type { AxiosResponse } from 'axios';
import type { ActionContext, ActionDefinition } from '../../connector_spec';

/*
 * WALLIX publishes no specification of this API. The responses in the tests of this folder are built
 * from the field names in the clients that WALLIX publishes, with invented values. They were not
 * captured from a Bastion.
 */

export const BASTION_URL = 'https://bastion.example.com';
export const API_URL = `${BASTION_URL}/api/v3.12`;
export const HEADERS = { 'X-Auth-User': 'elastic' };

export const PORTAL_PAGE = '<!doctype html><html lang="en"><body>Sign in</body></html>';
export const NOT_THE_API =
  'WALLIX Bastion did not return an API response. Check that the Bastion URL points at the Bastion and not at a portal or a proxy.';

export const makeCtx = (request: jest.Mock, url = BASTION_URL): ActionContext =>
  ({ client: { request }, config: { url, username: 'elastic' } }) as unknown as ActionContext;

/** Calls an action after parsing its input, the way the executor does. */
export const run = async (
  action: ActionDefinition,
  request: jest.Mock,
  input: unknown
): Promise<unknown> => action.handler(makeCtx(request), action.input.parse(input));

/** A client whose only response has this status and this body. */
export const responding = (status: number, data: unknown): jest.Mock =>
  jest.fn().mockResolvedValue({ status, data });

export const httpError = (status: number, data?: unknown): AxiosError =>
  new AxiosError(`Request failed with status code ${status}`, undefined, undefined, undefined, {
    status,
    data,
  } as AxiosResponse);
