/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import type { ActionContext, ActionDefinition } from '../../connector_spec';

export const FIREWALL_URL = 'https://opnsense.example.com:8443';
export const API_URL = `${FIREWALL_URL}/api`;

export const makeCtx = (request: jest.Mock, url = FIREWALL_URL): ActionContext =>
  ({ client: { request }, config: { url } }) as unknown as ActionContext;

/** Calls an action after parsing its input, the way the executor does. */
export const run = async (
  action: ActionDefinition,
  request: jest.Mock,
  input: unknown
): Promise<unknown> => action.handler(makeCtx(request), action.input.parse(input));

/** A client whose only answer has this body. OPNsense sends most of its refusals with HTTP 200. */
export const answering = (data: unknown) => jest.fn().mockResolvedValue({ status: 200, data });

export const PORTAL_PAGE = '<!DOCTYPE html><html><body>Sign in</body></html>';
export const NOT_OPNSENSE =
  'OPNsense did not return an API response. Check that the configured URL points at the firewall and not at a portal or a proxy.';
