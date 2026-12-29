/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import type { ActionContext, ActionDefinition } from '../../connector_spec';

export const CENTREON_URL = 'https://centreon.example.com/centreon';
export const API_URL = `${CENTREON_URL}/api/latest`;

export const makeCtx = (request: jest.Mock, url = CENTREON_URL): ActionContext =>
  ({ client: { request }, config: { url } }) as unknown as ActionContext;

/** Calls an action after parsing its input, the way the executor does. */
export const run = async (
  action: ActionDefinition,
  request: jest.Mock,
  input: unknown
): Promise<unknown> => action.handler(makeCtx(request), action.input.parse(input));

/** A client whose only response has this status and this body. */
export const responding = (status: number, data: unknown) =>
  jest.fn().mockResolvedValue({ status, data });

/** What Centreon sends for every change that it receives. */
export const commandSent = () => responding(204, '');

export const PORTAL_PAGE = '<!doctype html><html lang="en"><body>Sign in</body></html>';
export const NOT_CENTREON =
  'Centreon did not return an API response. Check that the configured URL points at Centreon, with its folder, and not at a portal or a proxy.';
export const NOT_CONFIRMED =
  'Centreon did not confirm the command. Check that the configured URL points at Centreon, with its folder, and not at a portal or a proxy.';
